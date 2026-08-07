import { describe, expect, it } from "vitest";
import { runValidation, runValidations, scanCommand, tokenize } from "../src/validation.js";

const cwd = process.cwd();

// Quoted: on Windows this is "C:\Program Files\nodejs\node.exe", and an unquoted
// path with a space is exactly what the tokenizer is supposed to keep together.
const NODE = `"${process.execPath}"`;

describe("tokenize", () => {
  it("splits on whitespace", () => {
    expect(tokenize("npm run test")).toEqual(["npm", "run", "test"]);
  });

  it("honours quotes so arguments with spaces survive", () => {
    expect(tokenize(`node -e "console.log(1)"`)).toEqual(["node", "-e", "console.log(1)"]);
    expect(tokenize(`npm test -- --grep 'my case'`)).toEqual([
      "npm", "test", "--", "--grep", "my case",
    ]);
  });

  it("preserves deliberately empty arguments", () => {
    expect(tokenize(`node -e ""`)).toEqual(["node", "-e", ""]);
  });

  it("rejects an unterminated quote", () => {
    expect(() => tokenize(`node -e "oops`)).toThrow(/Unterminated quote/);
  });
});

describe("scanCommand", () => {
  it("reports composition operators that appear outside quotes", () => {
    expect(scanCommand("npm test && npm run lint").unquotedOperators).toContain("&&");
    expect(scanCommand("npm test; ls").unquotedOperators).toContain(";");
    expect(scanCommand("npm test | tee log").unquotedOperators).toContain("|");
    expect(scanCommand("npm test > out.txt").unquotedOperators).toContain(">");
  });

  it("ignores the same characters when they are quoted", () => {
    expect(scanCommand(`npm test -- --grep "a && b"`).unquotedOperators).toEqual([]);
    expect(scanCommand(`node -e "process.exit(0)"`).unquotedOperators).toEqual([]);
  });
});

describe("runValidation trust boundary", () => {
  it("rejects binaries outside the allowlist for untrusted callers", async () => {
    const result = await runValidation("curl https://example.com", cwd, {
      trustLevel: "untrusted",
    });
    expect(result.status).toBe("rejected");
    expect(result.note).toContain("not an allowed binary");
    expect(result.exitCode).toBeNull();
  });

  it("rejects shell composition rather than passing it through as literal text", async () => {
    for (const command of ["npm test; rm -rf /", "npm test && npm run lint", "npm test | tee log"]) {
      const result = await runValidation(command, cwd, { trustLevel: "untrusted" });
      expect(result.status, command).toBe("rejected");
      expect(result.note, command).toContain("shell operators");
    }
  });

  it("allows inert characters inside quoted arguments", async () => {
    // ( ) { } [ ] mean nothing without a shell and occur in legitimate arguments.
    // Rejecting them wholesale blocks valid commands for no security benefit.
    const result = await runValidation(`node -e "process.exit(0)"`, cwd, {
      trustLevel: "untrusted",
    });
    expect(result.status).toBe("passed");
  });

  it("requires a bare binary name, not a path, for untrusted callers", async () => {
    // An absolute path ending in an allowlisted name could point at any binary,
    // so the allowlist matches the bare name and lets PATH resolve it.
    const result = await runValidation(`${NODE} -e "process.exit(0)"`, cwd, {
      trustLevel: "untrusted",
    });
    expect(result.status).toBe("rejected");
    expect(result.note).toContain("not an allowed binary");
  });

  it("allows non-allowlisted binaries for trusted (CLI) callers", async () => {
    // Deliberate asymmetry: a developer at a terminal already has a shell.
    const result = await runValidation(`${NODE} -e "process.exit(0)"`, cwd, {
      trustLevel: "trusted",
    });
    expect(result.status).toBe("passed");
  });
});

describe("runValidation failure handling", () => {
  it("reports a non-zero exit as data instead of throwing", async () => {
    // The starter rejected the promise here, destroying the entire report over
    // a single failing check — the exact outcome the tool exists to report.
    const result = await runValidation(`${NODE} -e "process.exit(3)"`, cwd, {
      trustLevel: "trusted",
    });
    expect(result.status).toBe("failed");
    expect(result.exitCode).toBe(3);
  });

  it("captures stdout and stderr separately", async () => {
    const script = "console.log('to-stdout'); console.error('to-stderr');";
    const result = await runValidation(`${NODE} -e "${script}"`, cwd, {
      trustLevel: "trusted",
    });
    expect(result.stdout).toContain("to-stdout");
    expect(result.stderr).toContain("to-stderr");
  });

  it("times out a hanging command instead of blocking forever", async () => {
    const script = "setTimeout(() => {}, 60000)";
    const result = await runValidation(`${NODE} -e "${script}"`, cwd, {
      trustLevel: "trusted",
      timeoutMs: 500,
    });
    expect(result.status).toBe("timed_out");
    expect(result.note).toContain("500ms");
  }, 15_000);

  it("truncates oversized output with an explicit marker", async () => {
    const script = "console.log('x'.repeat(50000))";
    const result = await runValidation(`${NODE} -e "${script}"`, cwd, {
      trustLevel: "trusted",
      maxOutputChars: 200,
    });
    expect(result.stdout).toContain("[truncated");
    expect(result.stdout.length).toBeLessThan(400);
  });

  it("reports a missing binary rather than crashing", async () => {
    const result = await runValidation("definitely-not-a-real-binary-xyz", cwd, {
      trustLevel: "trusted",
    });
    expect(result.status).toBe("rejected");
    expect(result.note).toContain("not found on PATH");
  });
});

describe("runValidations", () => {
  it("keeps running after a failure", async () => {
    const results = await runValidations(
      [
        `${NODE} -e "process.exit(1)"`,
        `${NODE} -e "process.exit(0)"`,
      ],
      cwd,
      { trustLevel: "trusted" },
    );
    expect(results).toHaveLength(2);
    expect(results[0]?.status).toBe("failed");
    expect(results[1]?.status).toBe("passed");
  });
});
