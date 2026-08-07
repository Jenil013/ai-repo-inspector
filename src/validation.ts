import { execFile } from "node:child_process";
import type { TrustLevel, ValidationResult } from "./types.js";

export const DEFAULT_TIMEOUT_MS = 120_000;
export const DEFAULT_MAX_OUTPUT_CHARS = 20_000;
const MAX_BUFFER = 8 * 1024 * 1024;

/**
 * Binaries an untrusted (model) caller may invoke.
 *
 * Honest limitation: this reduces casual misuse, it does not make execution safe.
 * `npm run <script>` still executes whatever package.json defines. The allowlist
 * blocks the obvious escapes (curl, bash, rm) and forces intent to be visible; it
 * is a speed bump on a road that should ideally be gated by explicit user consent.
 */
export const ALLOWED_BINARIES: readonly string[] = [
  "npm", "pnpm", "yarn", "npx", "node",
  "tsc", "vitest", "jest", "eslint", "prettier",
  "python", "python3", "pytest", "go", "cargo", "make",
];

export class CommandParseError extends Error {}

/**
 * Operators that express shell *composition* — chaining, piping, redirection,
 * substitution. We never invoke a shell, so these would be passed through as
 * literal argument text and silently do nothing like what the caller intended.
 *
 * Only composition operators are flagged, and only outside quotes. Characters
 * such as ( ) { } [ ] are inert without a shell and appear routinely inside
 * legitimate arguments (`node -e "process.exit(7)"`), so rejecting them wholesale
 * blocks valid commands for no security benefit.
 */
const COMPOSITION_OPERATORS = /(\|\||&&|[;|&<>\n\r]|\$\(|`)/;

export type ScannedCommand = {
  tokens: string[];
  /** Composition operators that appeared outside any quoted region. */
  unquotedOperators: string[];
};

/**
 * Split a command string into argv, honouring quotes, and report any unquoted
 * composition operators. Deliberately NOT a shell: no expansion, no substitution.
 */
export function scanCommand(command: string): ScannedCommand {
  const tokens: string[] = [];
  let current = "";
  let quote: string | null = null;
  let started = false;
  let unquoted = "";

  for (const char of command) {
    if (quote !== null) {
      if (char === quote) quote = null;
      else current += char;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      started = true;
      continue;
    }
    unquoted += char;
    if (/\s/.test(char)) {
      if (current !== "" || started) {
        tokens.push(current);
        current = "";
        started = false;
      }
      continue;
    }
    current += char;
  }

  if (quote !== null) throw new CommandParseError("Unterminated quote in command.");
  if (current !== "" || started) tokens.push(current);

  const found = unquoted.match(new RegExp(COMPOSITION_OPERATORS, "g")) ?? [];
  return { tokens, unquotedOperators: [...new Set(found)] };
}

/** Convenience wrapper returning argv only. */
export function tokenize(command: string): string[] {
  return scanCommand(command).tokens;
}

function truncate(text: string, limit: number): { text: string; truncated: boolean } {
  if (text.length <= limit) return { text, truncated: false };
  const kept = text.slice(0, limit);
  const dropped = text.length - limit;
  return {
    text: `${kept}\n[truncated ${dropped} of ${text.length} characters]`,
    truncated: true,
  };
}

export type RunOptions = {
  trustLevel?: TrustLevel;
  timeoutMs?: number;
  maxOutputChars?: number;
};

function reject(command: string, note: string): ValidationResult {
  return {
    command,
    status: "rejected",
    exitCode: null,
    stdout: "",
    stderr: "",
    durationMs: 0,
    note,
  };
}

/**
 * Run one validation command.
 *
 * Never rejects the returned promise. A non-zero exit is the expected, useful
 * outcome this tool exists to report — the starter rejected on it, which destroyed
 * the entire report over a single failing check.
 */
export function runValidation(
  command: string,
  cwd: string,
  options: RunOptions = {},
): Promise<ValidationResult> {
  const trustLevel = options.trustLevel ?? "untrusted";
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxOutputChars = options.maxOutputChars ?? DEFAULT_MAX_OUTPUT_CHARS;

  let scanned: ScannedCommand;
  try {
    scanned = scanCommand(command);
  } catch (error) {
    return Promise.resolve(reject(command, (error as Error).message));
  }
  const argv = scanned.tokens;

  const bin = argv[0];
  if (bin === undefined || bin === "") {
    return Promise.resolve(reject(command, "Empty command."));
  }

  // Applies at every trust level: without a shell these operators would be passed
  // through as literal text and quietly do nothing the caller expected.
  if (scanned.unquotedOperators.length > 0) {
    return Promise.resolve(
      reject(
        command,
        `Command uses shell operators (${scanned.unquotedOperators.join(" ")}) but runs ` +
          "without a shell, so chaining, piping, and redirection are unsupported. " +
          "Pass one program and its arguments, or use a separate validation command.",
      ),
    );
  }

  if (trustLevel === "untrusted") {
    if (!ALLOWED_BINARIES.includes(bin)) {
      return Promise.resolve(
        reject(
          command,
          `${JSON.stringify(bin)} is not an allowed binary for this caller. ` +
            `Give a bare program name (resolved via PATH), not a path. ` +
            `Allowed: ${ALLOWED_BINARIES.join(", ")}.`,
        ),
      );
    }
  }

  const startedAt = Date.now();
  return new Promise<ValidationResult>((resolve) => {
    execFile(
      bin,
      argv.slice(1),
      {
        cwd,
        timeout: timeoutMs,
        maxBuffer: MAX_BUFFER,
        windowsHide: true,
        encoding: "utf8",
      },
      (error, stdout, stderr) => {
        const durationMs = Date.now() - startedAt;
        const out = truncate(stdout ?? "", maxOutputChars);
        const err = truncate(stderr ?? "", maxOutputChars);

        const base = {
          command,
          stdout: out.text,
          stderr: err.text,
          durationMs,
        };

        if (error) {
          const e = error as NodeJS.ErrnoException & { code?: number | string; signal?: string };

          if (e.signal === "SIGTERM" || (e as { killed?: boolean }).killed) {
            resolve({
              ...base,
              status: "timed_out",
              exitCode: null,
              note: `Killed after exceeding ${timeoutMs}ms.`,
            });
            return;
          }
          if (e.code === "ENOENT") {
            resolve({
              ...base,
              status: "rejected",
              exitCode: null,
              note: `${JSON.stringify(bin)} was not found on PATH.`,
            });
            return;
          }
          // Ordinary non-zero exit: a first-class, reportable result.
          resolve({
            ...base,
            status: "failed",
            exitCode: typeof e.code === "number" ? e.code : null,
          });
          return;
        }

        resolve({ ...base, status: "passed", exitCode: 0 });
      },
    );
  });
}

/** Runs every command, in order. One failure never prevents the rest from running. */
export async function runValidations(
  commands: string[],
  cwd: string,
  options: RunOptions = {},
): Promise<ValidationResult[]> {
  const results: ValidationResult[] = [];
  for (const command of commands) {
    results.push(await runValidation(command, cwd, options));
  }
  return results;
}
