import type { ReviewReport, ValidationResult } from "./types.js";

/** Total character budget for a rendered report. Responses are spent from the
 *  caller's context window, so unbounded output is a correctness bug. */
export const DEFAULT_REPORT_BUDGET = 60_000;

/**
 * Choose a fence long enough to survive the content it wraps.
 *
 * The starter always opened with exactly three backticks, so any output containing
 * a fence — linter results, docs tests, this tool's own report — closed the block
 * early and let the remainder render as live Markdown.
 */
export function fenceFor(content: string): string {
  let longest = 0;
  for (const run of content.match(/`+/g) ?? []) {
    longest = Math.max(longest, run.length);
  }
  return "`".repeat(Math.max(3, longest + 1));
}

export function codeBlock(content: string, language = ""): string {
  const fence = fenceFor(content);
  return `${fence}${language}\n${content}\n${fence}`;
}

/** Escape characters that would otherwise break out of a Markdown heading or list item. */
export function escapeInline(text: string): string {
  return text.replace(/([\\`*_[\]<>])/g, "\\$1");
}

const STATUS_LABEL: Record<ValidationResult["status"], string> = {
  passed: "passed",
  failed: "FAILED",
  timed_out: "TIMED OUT",
  rejected: "REJECTED",
};

function describeFile(file: ReviewReport["changedFiles"][number]): string {
  const path = escapeInline(file.path);
  if (file.previousPath) {
    return `- ${escapeInline(file.previousPath)} → ${path} (${file.status})`;
  }
  return `- ${path} (${file.status})`;
}

function renderValidation(result: ValidationResult): string[] {
  const lines: string[] = [];
  lines.push(`### ${escapeInline(result.command)}`, "");

  const exit = result.exitCode === null ? "n/a" : String(result.exitCode);
  lines.push(
    `**Status:** ${STATUS_LABEL[result.status]} · **Exit code:** ${exit} · ` +
      `**Duration:** ${result.durationMs}ms`,
    "",
  );

  if (result.note) lines.push(`> ${result.note}`, "");

  if (result.stdout.trim()) {
    lines.push("**stdout**", codeBlock(result.stdout.trimEnd()), "");
  }
  // stderr is kept separately: the starter's `stdout || stderr` discarded it whenever
  // stdout was non-empty, which is where most test runners write their results.
  if (result.stderr.trim()) {
    lines.push("**stderr**", codeBlock(result.stderr.trimEnd()), "");
  }
  if (!result.stdout.trim() && !result.stderr.trim() && !result.note) {
    lines.push("_No output._", "");
  }
  return lines;
}

export function markdownReport(report: ReviewReport, budget = DEFAULT_REPORT_BUDGET): string {
  const lines: string[] = [];

  lines.push(`# Review Report`, "");
  lines.push(`- **Repository:** ${escapeInline(report.repositoryPath)}`);
  lines.push(`- **Base ref:** ${escapeInline(report.baseRef)}`);
  lines.push(`- **Generated:** ${report.generatedAt}`);
  lines.push("");

  const failures = report.validationResults.filter((r) => r.status !== "passed");
  lines.push(
    `**Summary:** ${report.changedFiles.length} changed file(s) · ` +
      `${report.validationResults.length} validation(s) · ${failures.length} not passing`,
    "",
  );

  lines.push("## Changed files", "");
  if (report.changedFiles.length === 0) {
    lines.push(`_No changes against \`${escapeInline(report.baseRef)}\`._`, "");
  } else {
    for (const file of report.changedFiles) lines.push(describeFile(file));
    lines.push("");
  }

  lines.push("## Validation output", "");
  if (report.validationResults.length === 0) {
    lines.push("_No validation commands were requested._", "");
  } else {
    for (const result of report.validationResults) lines.push(...renderValidation(result));
  }

  const rendered = lines.join("\n").trimEnd();
  if (rendered.length <= budget) return rendered;

  const marker = `\n\n_[report truncated at ${budget} characters; ${rendered.length - budget} omitted]_`;
  return rendered.slice(0, budget) + marker;
}

export function jsonReport(report: ReviewReport): string {
  return JSON.stringify(report, null, 2);
}

export function renderReport(
  report: ReviewReport,
  format: "markdown" | "json",
  budget = DEFAULT_REPORT_BUDGET,
): string {
  return format === "json" ? jsonReport(report) : markdownReport(report, budget);
}
