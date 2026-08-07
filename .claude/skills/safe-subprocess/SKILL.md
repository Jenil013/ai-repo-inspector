---
name: safe-subprocess
description: Use when spawning any child process in this repo — git commands, validation commands, or anything else. Covers execFile vs exec, bounding with timeout/maxBuffer, argument injection, and the MCP/CLI capability asymmetry.
---

# Safe subprocess execution

Under the MCP-first decision, the caller of this tool is a model that can be prompt-injected.
Subprocess execution is therefore the highest-risk surface in the repo.

## The rule

```ts
import { execFile } from "node:child_process";

execFile(bin, args, {
  cwd,
  timeout: 120_000,        // no default exists — a hung child blocks forever
  maxBuffer: 8 * 1024 * 1024,  // default is 1 MB; overflow kills the child and loses ALL output
  windowsHide: true,
  encoding: "utf8",
});
```

Never `exec()`. Never `execSync()`. Never `shell: true`. `exec` hands a single string to
`/bin/sh -c` (or `cmd.exe /d /s /c`), so every shell metacharacter in that string is live.
`.claude/hooks/guard-src.mjs` blocks all three and will reject the edit.

## Argument injection is a separate bug from command injection

Using `execFile` stops shell metacharacters. It does **not** stop an argument that the target
program interprets as a flag:

```ts
git(repo, ["diff", "--name-status", `${base}...HEAD`]);   // base = "--output=/etc/passwd"
```

No shell is involved and this is still a vulnerability. Defences, in order:

1. **Validate the format.** A git revspec has a known grammar — reject anything that doesn't
   match, and reject anything starting with `-` outright.
2. **Use `--`** to terminate option parsing before positional arguments.
3. **Never build one argv element out of unvalidated parts.**

## Failure is data, not an exception

A validation command exiting non-zero is the *expected, useful* result — it is the thing the
tool exists to report. Never reject the promise on non-zero exit; that destroys the whole
report over a single failing check. Return the result with `status: "failed"` and the exit
code, and keep running the remaining commands.

Capture stdout and stderr **separately and both**. `stdout || stderr` discards stderr whenever
stdout is non-empty, and most test runners write their results to stderr.

## Capability asymmetry (MCP vs CLI)

This is deliberate — see CLAUDE.md. Do not collapse it into one shared policy.

- **MCP path:** allowlist the binary. The caller is an injectable model, so arbitrary execution
  here is remote code execution triggerable by hostile text the model happened to read.
- **CLI path:** may permit arbitrary commands behind an explicit opt-in flag. A developer at a
  terminal already has a shell and gains no privilege they didn't have.

Ask "what does the caller already have?" — that question, not convenience, sets the boundary.

## Never

- Passing user input as the *binary* name, even allowlisted — resolve it against the allowlist
  and use the resolved value.
- Forwarding the full parent `env` without thought; it carries tokens and credentials.
- Logging the raw command string into the report without considering inline secrets.
