import { execFileSync } from "node:child_process";
import type { ChangedFile, ChangeStatus } from "./types.js";

const GIT_TIMEOUT_MS = 30_000;
const GIT_MAX_BUFFER = 16 * 1024 * 1024;

/** A git failure the caller can act on, with no stack trace or host path leakage. */
export class GitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GitError";
  }
}

/**
 * A git revision must not be mistaken for an option. `execFile` prevents shell
 * interpretation but NOT argument injection: a ref of `--output=/etc/passwd` is
 * still parsed by git as a flag. See the safe-subprocess skill.
 */
const REV_SPEC = /^[A-Za-z0-9][A-Za-z0-9._/@^~-]*$/;

export function assertValidRevSpec(ref: string): void {
  if (!REV_SPEC.test(ref) || ref.includes("..")) {
    throw new GitError(
      `Invalid base ref ${JSON.stringify(ref)}. Expected a branch, tag, or commit-ish ` +
        `such as "main", "v1.2.0", or "a1b2c3d".`,
    );
  }
}

function git(repositoryPath: string, args: string[]): string {
  try {
    return execFileSync("git", ["-c", "core.quotePath=false", ...args], {
      cwd: repositoryPath,
      encoding: "utf8",
      timeout: GIT_TIMEOUT_MS,
      maxBuffer: GIT_MAX_BUFFER,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  } catch (error) {
    const err = error as NodeJS.ErrnoException & { stderr?: string; signal?: string };
    if (err.code === "ENOENT") {
      throw new GitError("git is not installed or not on PATH.");
    }
    if (err.signal === "SIGTERM") {
      throw new GitError(`git timed out after ${GIT_TIMEOUT_MS}ms in ${repositoryPath}.`);
    }
    if (err.code === "ENOBUFS") {
      throw new GitError("git output exceeded the buffer limit; the diff is too large to inspect.");
    }
    const detail = (err.stderr ?? "").toString().trim() || err.message;
    throw new GitError(detail);
  }
}

function refExists(repositoryPath: string, ref: string): boolean {
  try {
    git(repositoryPath, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
    return true;
  } catch {
    return false;
  }
}

export function assertGitRepository(repositoryPath: string): void {
  let inside: string;
  try {
    inside = git(repositoryPath, ["rev-parse", "--is-inside-work-tree"]);
  } catch (error) {
    throw new GitError(
      `${repositoryPath} is not a Git repository (${(error as Error).message}).`,
    );
  }
  if (inside !== "true") {
    throw new GitError(`${repositoryPath} is not inside a Git work tree.`);
  }
}

/**
 * Resolve the ref to diff against. The starter hardcoded "main", which fails on
 * every repo using master/develop or a detached HEAD.
 */
export function resolveBaseRef(repositoryPath: string, baseRef?: string): string {
  if (baseRef !== undefined) {
    assertValidRevSpec(baseRef);
    if (!refExists(repositoryPath, baseRef)) {
      throw new GitError(`Base ref ${JSON.stringify(baseRef)} does not exist in this repository.`);
    }
    return baseRef;
  }

  // Prefer the remote's default branch, then common local names.
  try {
    const symbolic = git(repositoryPath, ["symbolic-ref", "--quiet", "refs/remotes/origin/HEAD"]);
    const candidate = symbolic.replace(/^refs\/remotes\//, "");
    if (candidate && refExists(repositoryPath, candidate)) return candidate;
  } catch {
    // no origin/HEAD configured — fall through
  }

  for (const candidate of ["main", "master", "develop"]) {
    if (refExists(repositoryPath, candidate)) return candidate;
  }

  throw new GitError(
    "Could not determine a base ref: no origin/HEAD, main, master, or develop found. " +
      "Pass an explicit base ref.",
  );
}

const STATUS_BY_CODE: Record<string, ChangeStatus> = {
  A: "added",
  M: "modified",
  D: "deleted",
  R: "renamed",
  C: "copied",
  T: "typechange",
  U: "unmerged",
};

/**
 * `git diff --name-status` emits `R100\told\tnew` for renames and `C75\told\tnew`
 * for copies. The starter compared the whole code against "A"/"D", so every rename
 * became "modified" with a single tab-joined path containing BOTH filenames.
 */
export function parseNameStatus(output: string): ChangedFile[] {
  const files: ChangedFile[] = [];
  for (const rawLine of output.split("\n")) {
    const line = rawLine.replace(/\r$/, "");
    if (!line) continue;

    const parts = line.split("\t");
    const code = parts[0] ?? "";
    const letter = code.charAt(0);
    const status = STATUS_BY_CODE[letter] ?? "modified";

    if ((letter === "R" || letter === "C") && parts.length >= 3) {
      files.push({ path: parts[2] as string, previousPath: parts[1] as string, status });
      continue;
    }

    const path = parts.slice(1).join("\t");
    if (path) files.push({ path, status });
  }
  return files;
}

export function changedFiles(repositoryPath: string, baseRef?: string): ChangedFile[] {
  assertGitRepository(repositoryPath);
  const base = resolveBaseRef(repositoryPath, baseRef);
  const output = git(repositoryPath, ["diff", "--name-status", `${base}...HEAD`, "--"]);
  return parseNameStatus(output);
}
