#!/usr/bin/env node
/**
 * Stop hook — refuses to end a turn with a red test suite.
 *
 * Honours `stop_hook_active` so a blocked stop cannot recurse infinitely.
 *
 * Exit 0 = allow the turn to end, exit 2 = block with failures on stderr.
 */
import { readFileSync, realpathSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";

/**
 * Windows paths are case-insensitive but module registries are not: a cwd of
 * `d:/repo` and `D:/repo` load two separate copies of vitest, so the test files'
 * `import { describe } from "vitest"` finds an uninitialised instance and every
 * suite fails with "failed to find the current suite". realpath gives the
 * canonical on-disk casing.
 */
function canonical(dir) {
  try {
    return realpathSync.native(dir);
  } catch {
    return dir;
  }
}

function readStdin() {
  try {
    return JSON.parse(readFileSync(0, "utf8"));
  } catch {
    return null;
  }
}

const event = readStdin();

// Already re-entered from a previous block — let the turn end rather than loop.
if (event?.stop_hook_active) process.exit(0);

const cwd = canonical(event?.cwd ?? process.cwd());

const result = spawnSync(
  process.execPath,
  [path.join("node_modules", "vitest", "vitest.mjs"), "run", "--reporter=dot"],
  { cwd, encoding: "utf8", timeout: 180_000, windowsHide: true },
);

if (result.error) {
  console.error(`test hook could not run: ${result.error.message}`);
  process.exit(0);
}

if (result.status !== 0) {
  const output = `${result.stdout ?? ""}${result.stderr ?? ""}`.trim();
  console.error(
    `Blocked: the test suite is failing, so this turn should not end yet.\n\n${output}\n\n` +
      `Fix the failures, or state explicitly that you are leaving them red and why.`,
  );
  process.exit(2);
}
process.exit(0);
