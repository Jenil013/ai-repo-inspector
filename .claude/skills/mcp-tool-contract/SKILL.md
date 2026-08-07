---
name: mcp-tool-contract
description: Use when adding, changing, or reviewing an MCP tool in src/mcp-server.ts — covers schema/handler parity, typing handlers off the Zod shape, error envelopes, response budgeting, and annotations.
---

# MCP tool contract

The MCP tool is this project's production surface and its caller is a model, not a human. A
tool that typechecks can still be completely broken; this checklist covers what `tsc` cannot see.

## The failure this exists to prevent

The shipped server declared `repo_path` in its Zod shape and read `input.repoPath` in its
handler. That key is permanently `undefined`, so `cwd: undefined` reached `execFileSync` and
every call silently inspected the *server's own* directory instead of the caller's repo. It
typechecked cleanly for one reason:

```ts
async (input: any) => { ... }   // ← the actual bug
```

**A wrong answer returned confidently is worse than a crash.** The typo was the symptom; the
`any` was the cause.

## Checklist

1. **Schema keys and handler reads must match exactly.** Destructure the handler parameter
   rather than dotting into it — destructuring an undeclared key is a compile error, dotting
   into it on an `any` is silence.
2. **Never type a handler `any`.** Let the SDK infer from the raw shape, or derive explicitly
   with `z.infer<typeof schema>`. If inference is fighting you, fix the schema — do not cast.
3. **Pick one naming convention** across the whole shape. The starter mixed `repo_path` with
   `baseRef` and `validationCommands` in a single tool; that alone invites the mismatch above.
4. **`.describe()` every field.** The model chooses arguments from these strings and nothing
   else. State units, defaults, and — critically — whether the field causes execution:
   `"Commands to run. THESE EXECUTE. Allowlisted binaries only."`
5. **Errors are return values, not throws.** A throw escaping the handler reaches the client as
   an opaque protocol error and leaks stack traces and absolute host paths. Return
   `{ content: [...], isError: true }` with a message that tells the model what to do differently.
6. **Budget the response.** Everything returned is spent from the caller's context window.
   Truncate with an explicit marker (`[truncated N of M lines]`) so the model knows it is
   looking at a partial view rather than silently reasoning from a cut-off log.
7. **Set `annotations`** (`readOnlyHint`, `destructiveHint`, `idempotentHint`) honestly. A tool
   that runs arbitrary validation commands is **not** read-only.
8. **Declare an `outputSchema`** and return `structuredContent` alongside the text block when
   the result has shape. Models parse structure far more reliably than prose.
9. **Handle transport lifecycle.** `server.connect()` needs a `.catch()`, plus SIGINT/SIGTERM
   handling — an unhandled rejection at the top level takes the server down silently.

## Never

- `console.log` anywhere reachable from the server — it corrupts JSON-RPC framing (see CLAUDE.md).
- Trusting a path argument as-is when the caller is a model. Verify it is a real work tree first.

## Verifying

Typechecking proves nothing about the contract. Run the stdio smoke test in the
`verify-inspector` skill and assert the response references the repo you actually passed.
