# Repository Inspector — agent guide

A developer tool that inspects changed files in a Git repo, optionally runs validation
commands, and renders a report. One shared core (`src/core.ts`) behind two adapters:
an MCP stdio server and a CLI.

## Product decision: MCP-first

**The MCP tool is the production surface.** The primary caller is an LLM coding agent, not a
human. The CLI is a thin developer/debug wrapper over the same core — kept behaviourally
consistent, but not the thing we optimise for.

This premise drives most design choices here, so don't relitigate it per-change:

- **The caller is prompt-injectable.** Anything the MCP tool can do, a hostile snippet in a
  README the model just read can also do. Capabilities are granted accordingly.
- **Responses land in a context window.** Output size is a correctness concern, not a cosmetic
  one. Unbounded output is a bug.
- **Errors must be data, not exceptions.** A failing validation is the *expected* result this
  tool exists to report — never a crash.

### Capability asymmetry (deliberate — do not "fix" this into symmetry)

`validationCommands` executes subprocesses. The two adapters get **different** grants:

| | MCP adapter | CLI adapter |
|---|---|---|
| Allowed binaries | allowlist only | any, behind an explicit opt-in flag |
| Rationale | caller is an injectable LLM | the developer already has a shell; no privilege is gained |

If you widen the MCP allowlist, you are widening a remote-code-execution surface. Treat it
that way.

## Invariants

These are the rules the original code broke. Breaking them again is a regression, and the
first three are mechanically enforced by `.claude/hooks/guard-src.mjs`.

1. **Never write to stdout from anything reachable by `src/mcp-server.ts`.** stdout *is* the
   JSON-RPC framing channel; a stray `console.log` corrupts the protocol stream and the client
   sees a parse error, not your message. Diagnostics go to `console.error`.

2. **Never `exec()` a shell string. Never `shell: true`.** Use `execFile`/`execFileSync` with
   an argv array.

3. **Always pass `timeout`, `maxBuffer`, and `windowsHide: true`.** The defaults are traps:
   `maxBuffer` is 1 MB (a large diff throws `ENOBUFS`) and there is no default timeout at all
   (a command awaiting input hangs the server forever).

4. **No `any` in MCP handlers.** Derive the handler's parameter type from the Zod shape. The
   shipped contract bug — schema declaring `repo_path` while the handler read `input.repoPath` —
   survived `tsc --strict` *only* because the handler was typed `async (input: any)`. The `any`
   was the root cause; the typo was merely the symptom.

5. **Validate anything interpolated into a git revspec.** A `baseRef` beginning with `-` is
   parsed by git as an option, not a revision. Validate the format and use `--` separators.

6. **ESM.** `"type": "module"` with `moduleResolution: NodeNext` — every relative import carries
   an explicit `.js` extension, even though the source file is `.ts`.

7. **Every MCP tool field needs `.describe()`.** The model is the caller, and an undescribed
   field is an invisible affordance. Say explicitly when a parameter causes execution.

## Verification

Never claim a change works on the strength of a typecheck alone.

```bash
npm run typecheck     # tsc --noEmit
npm test              # vitest run
npm run build         # dist/cli.js must exist afterwards
```

The MCP path also needs a real stdio smoke test — pipe `initialize` then a `tools/call` frame
into the server and assert on the response. A typecheck cannot catch a schema/handler key
mismatch, which is exactly how the headline bug shipped. See the `verify-inspector` skill.

## Layout

```
src/core.ts         shared orchestration    src/git.ts         Git inspection
src/cli.ts          CLI adapter             src/validation.ts  subprocess execution
src/mcp-server.ts   MCP adapter             src/report.ts      report rendering
src/types.ts        shared types            test/              vitest suites
```

## Context

This repo is an assessment starter that shipped with deliberate defects. When something looks
wrong, it probably is — prefer fixing the root cause over patching the symptom, and prefer a
regression test over a claim.
