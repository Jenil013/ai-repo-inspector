import { changedFiles } from "./git.js";
import { renderReport } from "./report.js";
import type { ReviewReport, ReviewRequest } from "./types.js";
import { runValidations } from "./validation.js";

export type ReviewOutcome = {
  /** Structured result — returned to MCP callers as structuredContent. */
  report: ReviewReport;
  /** Rendered in the requested format. */
  text: string;
};

/**
 * Build the structured review. Adapters render it; they do not reimplement it.
 * This is what keeps the CLI and the MCP tool behaviourally consistent.
 */
export async function buildReview(request: ReviewRequest): Promise<ReviewReport> {
  const files = changedFiles(request.repositoryPath, request.baseRef);

  const validationResults = await runValidations(
    request.validationCommands ?? [],
    request.repositoryPath,
    {
      trustLevel: request.trustLevel ?? "untrusted",
      timeoutMs: request.timeoutMs,
      maxOutputChars: request.maxOutputChars,
    },
  );

  return {
    repositoryPath: request.repositoryPath,
    baseRef: request.baseRef ?? "auto",
    generatedAt: new Date().toISOString(),
    changedFiles: files,
    validationResults,
    truncated: validationResults.some((r) => r.stdout.includes("[truncated ") || r.stderr.includes("[truncated ")),
  };
}

export async function reviewRepository(request: ReviewRequest): Promise<ReviewOutcome> {
  const report = await buildReview(request);
  return {
    report,
    text: renderReport(report, request.format ?? "markdown"),
  };
}
