#!/usr/bin/env node
/**
 * PostToolUse guard for src/**.ts.
 *
 * Enforces the two invariants in CLAUDE.md that a typechecker cannot see:
 *   1. no shell execution  (`exec`/`execSync` from child_process, or `shell: true`)
 *   2. no stdout writes on any code path reachable from the MCP server
 *
 * Exit 0 = allow, exit 2 = block with the reason on stderr (fed back to the agent).
 */
import { readFileSync } from "node:fs";
import path from "node:path";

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

// Normalise to posix-style repo-relative so this behaves the same on Windows and CI.
const rel = path.relative(event.cwd ?? process.cwd(), filePath).split(path.sep).join("/");
if (!rel.startsWith("src/") || !rel.endsWith(".ts")) process.exit(0);

let source;
try {
  source = readFileSync(filePath, "utf8");
} catch {
  process.exit(0); // deleted or unreadable — nothing to check
}

const violations = [];

// --- 1. shell execution -----------------------------------------------------
// Only flag `exec`/`execSync` actually imported from child_process, so that
// unrelated `.exec(` calls (e.g. RegExp.prototype.exec) are not false positives.
const importMatch = source.match(
  /import\s*\{([^}]*)\}\s*from\s*["']node:child_process["']/,
);
if (importMatch) {
  const named = importMatch[1]
    .split(",")
    .map((s) => s.trim().split(/\s+as\s+/)[0].trim())
    .filter(Boolean);
  const banned = named.filter((n) => n === "exec" || n === "execSync");
  if (banned.length > 0) {
    violations.push(
      `imports ${banned.join(", ")} from node:child_process — these spawn a shell.\n` +
        `  Use execFile/execFileSync with an argv array instead (see the safe-subprocess skill).`,
    );
  }
}
if (/\bshell\s*:\s*true\b/.test(source)) {
  violations.push("sets `shell: true` — reintroduces shell interpretation of arguments.");
}

// Subprocess calls must be bounded. Unbounded output throws ENOBUFS at 1 MB and
// there is no default timeout at all.
if (/\bexecFile(Sync)?\s*\(/.test(source)) {
  if (!/\btimeout\s*:/.test(source)) {
    violations.push("calls execFile without a `timeout` — a hung child blocks the server forever.");
  }
  if (!/\bmaxBuffer\s*:/.test(source)) {
    violations.push("calls execFile without a `maxBuffer` — output over 1 MB throws ENOBUFS.");
  }
}

// --- 2. stdout on the MCP path ---------------------------------------------
// stdout is the JSON-RPC framing channel. Everything in src/ except the CLI
// adapter is reachable from the MCP server, so it must never write there.
if (rel !== "src/cli.ts" && /\bconsole\.log\s*\(/.test(source)) {
  violations.push(
    "writes to stdout via console.log on a path reachable from the MCP server.\n" +
      "  stdout is the JSON-RPC framing channel — this corrupts the protocol stream.\n" +
      "  Use console.error for diagnostics.",
  );
}

if (violations.length > 0) {
  console.error(
    `Blocked: ${rel} violates a project invariant (see CLAUDE.md).\n\n` +
      violations.map((v) => `- ${rel} ${v}`).join("\n\n"),
  );
  process.exit(2);
}
process.exit(0);
