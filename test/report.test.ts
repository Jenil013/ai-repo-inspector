import { describe, expect, it } from "vitest";
import { codeBlock, escapeInline, fenceFor, markdownReport } from "../src/report.js";
import type { ReviewReport, ValidationResult } from "../src/types.js";

function result(overrides: Partial<ValidationResult> = {}): ValidationResult {
  return {
    command: "npm test",
    status: "passed",
    exitCode: 0,
    stdout: "ok",
    stderr: "",
    durationMs: 12,
    ...overrides,
  };
}

function report(overrides: Partial<ReviewReport> = {}): ReviewReport {
  return {
    repositoryPath: "/work/sample",
    baseRef: "main",
    generatedAt: "2026-01-01T00:00:00.000Z",
    changedFiles: [{ path: "src/index.ts", status: "modified" }],
    validationResults: [result()],
    truncated: false,
    ...overrides,
  };
}

describe("markdownReport", () => {
  it("lists changed files and validation output", () => {
    const output = markdownReport(report());
    expect(output).toContain("src/index.ts (modified)");
    expect(output).toContain("npm test");
    expect(output).toContain("ok");
  });

  it("renders renames with both paths", () => {
    const output = markdownReport(
      report({
        changedFiles: [{ path: "src/new.ts", previousPath: "src/old.ts", status: "renamed" }],
      }),
    );
    expect(output).toContain("src/old.ts");
    expect(output).toContain("src/new.ts");
    expect(output).toContain("(renamed)");
  });

  it("distinguishes failed validations from passing ones", () => {
    const output = markdownReport(
      report({ validationResults: [result({ status: "failed", exitCode: 1 })] }),
    );
    expect(output).toContain("FAILED");
    expect(output).toContain("**Exit code:** 1");
  });

  it("reports stderr even when stdout is non-empty", () => {
    // The starter used `stdout || stderr`, silently dropping stderr — which is
    // where most test runners actually write their results.
    const output = markdownReport(
      report({ validationResults: [result({ stdout: "some stdout", stderr: "the real failure" })] }),
    );
    expect(output).toContain("some stdout");
    expect(output).toContain("the real failure");
  });

  it("handles empty states", () => {
    const output = markdownReport(report({ changedFiles: [], validationResults: [] }));
    expect(output).toContain("No changes against");
    expect(output).toContain("No validation commands were requested");
  });

  it("enforces the total size budget", () => {
    const output = markdownReport(report({ validationResults: [result({ stdout: "x".repeat(5000) })] }), 500);
    expect(output.length).toBeLessThan(700);
    expect(output).toContain("report truncated");
  });
});

describe("fence escaping", () => {
  it("picks a fence longer than any backtick run in the content", () => {
    expect(fenceFor("plain")).toBe("```");
    expect(fenceFor("a ``` b")).toBe("````");
    expect(fenceFor("a ````` b")).toBe("``````");
  });

  it("does not let output break out of its code block", () => {
    // A three-backtick fence inside the output closed the block early in the
    // starter, letting the rest of the log render as live Markdown.
    const hostile = "before\n```\n# injected heading\n";
    const block = codeBlock(hostile);
    const fence = block.split("\n")[0] as string;
    expect(fence.length).toBeGreaterThan(3);
    expect(block.endsWith(fence)).toBe(true);
  });

  it("escapes inline markdown in headings", () => {
    expect(escapeInline("weird_*name*.ts")).toBe("weird\\_\\*name\\*.ts");
  });
});
