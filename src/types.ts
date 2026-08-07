/** How much the caller is trusted to execute. See CLAUDE.md — this asymmetry is deliberate. */
export type TrustLevel =
  /** Caller is a model and may be prompt-injected: allowlisted binaries only. */
  | "untrusted"
  /** Caller is a developer at a terminal who already has a shell: no allowlist. */
  | "trusted";

export type ChangeStatus =
  | "added"
  | "modified"
  | "deleted"
  | "renamed"
  | "copied"
  | "typechange"
  | "unmerged"
  | "untracked";

export type ChangedFile = {
  path: string;
  status: ChangeStatus;
  /** Only set for renames and copies. */
  previousPath?: string;
};

export type ValidationStatus =
  | "passed"
  /** Ran to completion and exited non-zero. This is a normal, reportable result. */
  | "failed"
  /** Killed after exceeding the timeout. */
  | "timed_out"
  /** Refused before execution — not on the allowlist, or unparseable. */
  | "rejected";

export type ValidationResult = {
  command: string;
  status: ValidationStatus;
  /** null when the command was rejected or killed before exiting. */
  exitCode: number | null;
  stdout: string;
  stderr: string;
  durationMs: number;
  /** Set when the command never ran, or was cut short. */
  note?: string;
};

export type ReviewReport = {
  repositoryPath: string;
  baseRef: string;
  generatedAt: string;
  changedFiles: ChangedFile[];
  validationResults: ValidationResult[];
  /** True when any output in this report was truncated to fit the size budget. */
  truncated: boolean;
};

export type ReportFormat = "markdown" | "json";

export type ReviewRequest = {
  repositoryPath: string;
  baseRef?: string;
  validationCommands?: string[];
  format?: ReportFormat;
  /** Defaults to "untrusted" — the safe default for the MCP-first surface. */
  trustLevel?: TrustLevel;
  /** Per-command timeout in milliseconds. */
  timeoutMs?: number;
  /** Maximum characters of captured output retained per stream, per command. */
  maxOutputChars?: number;
};
