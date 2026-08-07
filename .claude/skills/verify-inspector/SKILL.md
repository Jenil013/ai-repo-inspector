---
name: verify-inspector
description: Use before claiming any change to this repo works, and before committing — the full verification ritual including the MCP stdio smoke test that a typecheck cannot replace.
---

# Verifying the inspector

**Evidence before assertions.** A typecheck is necessary and nowhere near sufficient here: the
headline defect in this repo typechecked cleanly and was still 100% broken at runtime.

## 1. Static

```bash
npm run typecheck     # tsc --noEmit
npm test              # vitest run
npm run build         # then confirm dist/cli.js actually exists
```

`npm run build` is not redundant with `typecheck` — the starter's `rootDir: "."` emitted
`dist/src/cli.js` while `package.json` `bin` pointed at `dist/cli.js`, so the published binary
resolved to nothing. Check the artifact, not just the exit code.

## 2. CLI end-to-end

```bash
# a path containing a space — regression guard for the argv .split(" ") defect
npm run inspector -- review --repo "./fixtures/sample repo" --format json

# a FAILING validation must still produce a report, not a stack trace
npm run inspector -- review --repo ./fixtures/sample-repo --validate "npm test"
```

Assert: the report names the repo you passed; a failed check renders as `failed` rather than
aborting the run; the process exit code reflects the outcome.

## 3. MCP stdio smoke — the one that matters

This is the only check that catches schema/handler key mismatches. Pipe two JSON-RPC frames
into the server over stdin and read the response:

```bash
printf '%s\n%s\n' \
  '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"smoke","version":"0"}}}' \
  '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"review_repository","arguments":{"repo_path":"./fixtures/sample-repo"}}}' \
  | npm run --silent mcp-server
```

Assert all of:

- The response references **the repo you passed**, not the server's own working directory.
  This is precisely how the shipped bug hid — it returned a confident, wrong answer.
- **stdout carries only JSON-RPC.** Any human-readable line means something logged to stdout
  and the protocol stream is corrupt.
- A failing validation returns a report with `status: "failed"`, not a protocol-level error.
- Oversized output is truncated with an explicit marker.
- An invalid `repo_path` returns `isError: true` with an actionable message — not a raw stack
  trace, and not an absolute host path.

## 4. Before committing

Confirm what you are about to claim is what you actually observed. If a check was skipped, say
so. If something is left red, say that too — and why.
