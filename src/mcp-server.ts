#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { reviewRepository } from "./core.js";
import { ALLOWED_BINARIES } from "./validation.js";

/**
 * Input shape.
 *
 * Naming is snake_case throughout. The starter mixed `repo_path` with `baseRef`
 * and `validationCommands` in a single shape, which is what made the original
 * schema/handler key mismatch easy to miss.
 */
export const inputSchema = {
  repo_path: z
    .string()
    .min(1)
    .describe("Absolute or relative path to the Git repository to inspect."),
  base_ref: z
    .string()
    .optional()
    .describe(
      "Git ref to diff against, e.g. 'main' or 'v1.2.0'. " +
        "Defaults to the repository's default branch (origin/HEAD, then main/master/develop).",
    ),
  validation_commands: z
    .array(z.string())
    .optional()
    .describe(
      "Commands to run inside the repository. THESE EXECUTE AS SUBPROCESSES. " +
        "No shell is used, so pipes, redirects and chaining are unsupported. " +
        `Only these binaries are permitted: ${ALLOWED_BINARIES.join(", ")}. ` +
        "Each command is bounded by a timeout and its output is truncated.",
    ),
  format: z
    .enum(["markdown", "json"])
    .optional()
    .describe("Rendering of the text block. Defaults to 'markdown'."),
};

const changedFileSchema = z.object({
  path: z.string(),
  status: z.string(),
  previousPath: z.string().optional(),
});

const validationResultSchema = z.object({
  command: z.string(),
  status: z.string(),
  exitCode: z.number().nullable(),
  stdout: z.string(),
  stderr: z.string(),
  durationMs: z.number(),
  note: z.string().optional(),
});

export const outputSchema = {
  repositoryPath: z.string(),
  baseRef: z.string(),
  generatedAt: z.string(),
  changedFiles: z.array(changedFileSchema),
  validationResults: z.array(validationResultSchema),
  truncated: z.boolean(),
};

export function createServer(): McpServer {
  const server = new McpServer({ name: "repository-inspector", version: "2.0.0" });

  server.registerTool(
    "review_repository",
    {
      title: "Review repository",
      description:
        "Inspects changed files in a Git repository against a base ref, optionally runs " +
        "validation commands, and returns a review report. Returns structured results " +
        "alongside a rendered text report.",
      inputSchema,
      outputSchema,
      annotations: {
        // Not read-only: validation_commands executes subprocesses.
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    // No `any` here. The parameter type is inferred from inputSchema, so reading a
    // key that does not exist in the schema is a compile error rather than silent
    // `undefined` — which is exactly how the starter's bug survived `tsc --strict`.
    async ({ repo_path, base_ref, validation_commands, format }) => {
      try {
        const { report, text } = await reviewRepository({
          repositoryPath: repo_path,
          baseRef: base_ref,
          validationCommands: validation_commands,
          format: format ?? "markdown",
          // The caller is a model and may be prompt-injected: allowlist enforced.
          trustLevel: "untrusted",
        });

        return {
          content: [{ type: "text" as const, text }],
          structuredContent: report,
        };
      } catch (error) {
        // Errors are returned as data. A throw escaping the handler reaches the client
        // as an opaque protocol error and leaks stack traces and absolute host paths.
        const message = error instanceof Error ? error.message : String(error);
        return {
          content: [
            { type: "text" as const, text: `Could not review the repository: ${message}` },
          ],
          isError: true,
        };
      }
    },
  );

  return server;
}

async function startStdioServer(): Promise<void> {
  const server = createServer();
  const transport = new StdioServerTransport();

  const shutdown = async (): Promise<void> => {
    try {
      await server.close();
    } finally {
      process.exit(0);
    }
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());

  await server.connect(transport);
}

// Only start the transport when run directly, so tests can import createServer()
// and drive it over an in-memory transport.
const entry = process.argv[1];
if (entry !== undefined && import.meta.url === pathToFileURL(entry).href) {
  // stdout is the JSON-RPC framing channel — diagnostics must go to stderr only.
  startStdioServer().catch((error: unknown) => {
    console.error("Failed to start repository-inspector MCP server:", error);
    process.exit(1);
  });
}
