#!/usr/bin/env node
/**
 * PostToolUse typecheck for src/**.ts and test/**.ts.
 *
 * Invokes the local tsc through `node` rather than `npx`/`tsc` so there is no
 * dependency on shell resolution or Windows .cmd shims.
 *
 * Exit 0 = allow, exit 2 = block with the compiler output on stderr.
 */
import { readFileSync, realpathSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";

/** Canonical on-disk casing; see the note in run-tests.mjs. */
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
const filePath = event?.tool_input?.file_path;
if (!filePath) process.exit(0);

const cwd = canonical(event.cwd ?? process.cwd());
const rel = path.relative(cwd, filePath).split(path.sep).join("/");
if (!/^(src|test)\/.*\.ts$/.test(rel)) process.exit(0);

const result = spawnSync(
  process.execPath,
  [path.join("node_modules", "typescript", "bin", "tsc"), "-p", "tsconfig.check.json"],
  { cwd, encoding: "utf8", timeout: 120_000, windowsHide: true },
);

if (result.error) {
  // Never block on infrastructure trouble — only on real type errors.
  console.error(`typecheck hook could not run: ${result.error.message}`);
  process.exit(0);
}

if (result.status !== 0) {
  const output = `${result.stdout ?? ""}${result.stderr ?? ""}`.trim();
  console.error(`Blocked: typecheck failed after editing ${rel}.\n\n${output}`);
  process.exit(2);
}
process.exit(0);
