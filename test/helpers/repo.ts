import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const created: string[] = [];

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    timeout: 30_000,
    maxBuffer: 4 * 1024 * 1024,
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

/**
 * Create a throwaway repo with `main` as the base and one added file on a
 * feature branch, so `main...HEAD` produces a non-empty diff.
 *
 * `dirName` may contain a space — that is deliberate, it exercises the argv
 * handling that the starter's `.split(" ")[0]` broke.
 */
export function makeRepo(dirName = "repo"): string {
  const root = mkdtempSync(join(tmpdir(), "inspector-"));
  created.push(root);
  const dir = join(root, dirName);

  execFileSync("git", ["init", "-b", "main", dir], {
    encoding: "utf8",
    timeout: 30_000,
    maxBuffer: 1024 * 1024,
    windowsHide: true,
  });

  git(dir, "config", "user.email", "test@example.com");
  git(dir, "config", "user.name", "Inspector Test");
  git(dir, "config", "commit.gpgsign", "false");

  writeFileSync(join(dir, "base.txt"), "base\n");
  git(dir, "add", ".");
  git(dir, "commit", "-m", "base commit");

  git(dir, "checkout", "-b", "feature");
  writeFileSync(join(dir, "added.txt"), "added\n");
  git(dir, "add", ".");
  git(dir, "commit", "-m", "add a file");

  return dir;
}

export function cleanupRepos(): void {
  for (const dir of created.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
}
