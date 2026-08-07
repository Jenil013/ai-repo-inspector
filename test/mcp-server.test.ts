import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterAll, describe, expect, it } from "vitest";
import { createServer } from "../src/mcp-server.js";
import type { ReviewReport } from "../src/types.js";
import { cleanupRepos, makeRepo } from "./helpers/repo.js";

afterAll(() => cleanupRepos());

async function connectedClient(): Promise<Client> {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "0.0.0" });
  await Promise.all([
    createServer().connect(serverTransport),
    client.connect(clientTransport),
  ]);
  return client;
}

describe("review_repository tool contract", () => {
  it("advertises the tool with described parameters", async () => {
    const client = await connectedClient();
    const { tools } = await client.listTools();
    const tool = tools.find((t) => t.name === "review_repository");

    expect(tool).toBeDefined();
    const properties = tool?.inputSchema.properties as Record<string, { description?: string }>;
    expect(Object.keys(properties)).toEqual(
      expect.arrayContaining(["repo_path", "base_ref", "validation_commands", "format"]),
    );

    // Every field needs a description — the model has nothing else to go on.
    for (const [name, schema] of Object.entries(properties)) {
      expect(schema.description, `${name} is missing .describe()`).toBeTruthy();
    }
    // The field that executes must say so.
    expect(properties.validation_commands?.description).toMatch(/EXECUTE/);
  });

  it("declares itself as not read-only, since it executes commands", async () => {
    const client = await connectedClient();
    const { tools } = await client.listTools();
    const tool = tools.find((t) => t.name === "review_repository");
    expect(tool?.annotations?.readOnlyHint).toBe(false);
  });

  it("inspects the repository it was given, not the server's own directory", async () => {
    // THE headline defect: the schema declared `repo_path` while the handler read
    // `input.repoPath`, so `cwd` was always undefined and every call silently
    // reviewed the server's own working directory. It typechecked because the
    // handler was `async (input: any)`.
    const dir = makeRepo();
    const client = await connectedClient();

    const result = await client.callTool({
      name: "review_repository",
      arguments: { repo_path: dir },
    });

    expect(result.isError).toBeFalsy();
    const structured = result.structuredContent as ReviewReport;
    expect(structured.repositoryPath).toBe(dir);
    expect(structured.changedFiles).toEqual([{ path: "added.txt", status: "added" }]);

    const text = (result.content as Array<{ type: string; text: string }>)[0]?.text ?? "";
    expect(text).toContain("added.txt");
  });

  it("returns json when asked", async () => {
    const dir = makeRepo();
    const client = await connectedClient();
    const result = await client.callTool({
      name: "review_repository",
      arguments: { repo_path: dir, format: "json" },
    });

    const text = (result.content as Array<{ type: string; text: string }>)[0]?.text ?? "";
    expect(() => JSON.parse(text)).not.toThrow();
  });

  it("returns an error envelope instead of throwing on a bad path", async () => {
    const client = await connectedClient();
    const result = await client.callTool({
      name: "review_repository",
      arguments: { repo_path: "./definitely-not-a-repo-xyz" },
    });

    expect(result.isError).toBe(true);
    const text = (result.content as Array<{ type: string; text: string }>)[0]?.text ?? "";
    expect(text).toContain("Could not review the repository");
    // No stack traces leaked to the caller.
    expect(text).not.toContain("    at ");
  });

  it("refuses non-allowlisted validation commands from an MCP caller", async () => {
    const dir = makeRepo();
    const client = await connectedClient();
    const result = await client.callTool({
      name: "review_repository",
      arguments: { repo_path: dir, validation_commands: ["curl https://example.com"] },
    });

    const structured = result.structuredContent as ReviewReport;
    expect(structured.validationResults[0]?.status).toBe("rejected");
    expect(structured.validationResults[0]?.note).toContain("not an allowed binary");
  });

  it("rejects a call that omits the required repo_path", async () => {
    // The SDK validates against the declared schema before the handler runs and
    // surfaces the failure as an error envelope naming the offending field, rather
    // than as a thrown protocol error. That is the behaviour we want a model to see.
    const client = await connectedClient();
    const result = await client.callTool({ name: "review_repository", arguments: {} });

    expect(result.isError).toBe(true);
    const text = (result.content as Array<{ type: string; text: string }>)[0]?.text ?? "";
    expect(text).toContain("repo_path");
    expect(text).toMatch(/required/i);
  });
});
