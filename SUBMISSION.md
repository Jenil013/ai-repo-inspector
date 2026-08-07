# Submission

## What did you investigate first, and why?

The README says of the MCP server: *"Inspect the implementation to determine its current input
contract."* That is a pointer, so I started there, and `src/mcp-server.ts` was broken outright.
The Zod shape declared `repo_path`; the handler read `input.repoPath`. That key is permanently
`undefined`, so `repositoryPath: undefined` flowed into `execFileSync(..., { cwd: undefined })`
and **every call silently inspected the server's own working directory instead of the caller's
repository**. Not a crash, a confident wrong answer, which is worse.

It passed `tsc --strict` for exactly one reason:

```ts
async (input: any) => { ... }
```

That reframed the whole exercise for me. The typo was the symptom; the `any` was the cause. So I
went looking for the same shape of defect elsewhere, places where a type or a document *claims*
something the runtime does not honour, and found several: `format: "json"` advertised in the
types, the CLI, and the README but silently ignored by `core.ts`; `ValidationResult.status: "failed"` declared but never constructible because failures rejected instead; `bin` pointing at
`dist/cli.js` while `tsc` emitted `dist/src/cli.js`.

Second pass was the trust boundary. `validationCommands: string[]` fed straight into `exec()`,
a shell string, reachable from an MCP tool. Under an MCP-first reading that is remote code
execution triggerable by prompt injection.

## What did you choose to implement or fix?

Ordered by value, highest first.

1. **The MCP contract** (`src/mcp-server.ts`). Fixed the key mismatch, removed `any` so the
  handler types are inferred from the schema, unified on snake_case, moved to `registerTool`
   with `annotations` and an `outputSchema`, added `.describe()` to every field, wrapped the
   handler so errors return `isError` envelopes instead of leaking stack traces, and added
   transport lifecycle handling. Split `createServer()` from the stdio bootstrap so the
   contract is testable.
2. **The trust boundary** (`src/validation.ts`). Replaced `exec()` with `execFile` on an argv
  array, added a binary allowlist for untrusted callers, bounded every run with `timeout` and
   `maxBuffer`, and, most importantly, **stopped treating a failing check as a crash**. A
   non-zero exit is now `status: "failed"` with its exit code, and the remaining commands still
   run. stdout and stderr are captured separately; the starter's `stdout || stderr` discarded
   stderr whenever stdout was non-empty, which is where most runners write results.
3. **The output contract** (`src/report.ts`). Fences are now sized to survive their content
  (any backticks in output previously broke out of the code block and rendered as live
   Markdown), output is truncated with explicit markers at both the per-command and whole-report
   level, validation status is actually rendered, and the JSON format that was advertised
   everywhere now exists.
4. **Git handling** (`src/git.ts`). Revspec validation (a `base_ref` of `--output=…` was argument
  injection even without a shell), default-branch resolution instead of a hardcoded `main`,
   correct rename/copy parsing (`R100\told\tnew` previously became one tab-joined path labelled
   "modified"), work-tree verification, `core.quotePath=false`, and bounded execution.
5. **The CLI** (`src/cli.ts`). Removed `argv[++index]?.split(" ")[0]`, which silently truncated
  any path containing a space, a guaranteed failure on Windows. Added bounds checks (a
   trailing `--validate` pushed `undefined` into a `string[]`), format validation instead of an
   unchecked cast, rejection of unknown flags, `--help`, `--out`, `--stdout`, and exit codes
   that reflect the outcome. Exported `parseArgs` so it is testable at all.
6. **Build and CI.** `rootDir: "src"` so `bin` resolves to a file that exists;
  `noUncheckedIndexedAccess` on; CI extended to a Windows/macOS/Linux × Node 20/22 matrix. The
   Linux-only matrix is precisely why the space-in-path defect was invisible.
7. **Tests.** 1 test over 1 module became **55 tests over 5**, with a regression test tied to
  each defect above, including an end-to-end MCP test over an in-memory transport that
   asserts the tool inspects the repository it was given.
8. **The agent harness** (`.claude/`, `CLAUDE.md`, `skills`, `hooks`, `subagent`). Detailed below.



## What did you intentionally not do?

- **Did not go CLI-first or hybrid.** Most code touching a tool like this is now run by an agent,
not typed by a human, and an agent harnesses MCP far more easily: `tools/list` for discovery, a
typed schema with described fields, structured output, failures as `isError` data. Driving a
CLI it must instead infer flags from `--help`, scrape free-text stdout, and reverse-engineer
exit codes, each a silent failure point. I rejected hybrid because it grants the union of both
capability sets, which is how `exec()` on an arbitrary string became reachable from a
prompt-injectable caller; the asymmetry below only holds if one interface is named primary.
- **No concurrency for validations.** Sequential execution is predictable and the reporting
story is clearer. Parallelism is easy to add later and buys little for typical check counts.
- **No streaming or pagination over MCP.** I bounded response size instead. Pagination is the
right answer at a larger scale but needs a cursor design I could not justify here.
- **No lint/format tooling.** Real value, but it would have produced a large mechanical diff
that obscured the substantive fixes.
- **No confinement of** `repo_path` **to an allowed root.** Any host path is still readable. For a
locally-run developer tool that matches the existing trust model, but it is the first thing
I would add if this were hosted. Noted below.
- **Did not remove** `validation_commands` **from MCP entirely.** That would be the maximally safe
option; I judged an allowlist the better trade against the tool's purpose. See below.



## Interface decision

- **Decision:** MCP-first, with a CLI retained as a thin developer/debug adapter over the same
core.
- **Primary user and execution environment:** an LLM coding agent, calling a stdio MCP server
running locally on the developer's machine under that developer's own credentials. The human
developer is a secondary user who mostly reaches for the CLI when debugging the tool itself.
- **Trust boundary and allowed capabilities:** the boundary sits at the *caller*, not the
process. Both adapters run with identical OS privilege, so the distinction is not what the
code *can* do but what the caller can be *induced* to do. An LLM is prompt-injectable: hostile
text in a README it just read can propose a tool call. So the two adapters get deliberately
**asymmetric grants**, over MCP, `validation_commands` is restricted to an allowlist of
binaries with no shell; over the CLI, `--allow-any-command` waives that, because a developer
at a terminal already has a shell and gains no privilege they did not have. Symmetry here
would be a bug, not a virtue.
- **Reliability, discoverability, latency/context, and output tradeoffs:** *Reliability*, the
MCP path must never throw across the protocol boundary, so failures are `isError` envelopes
and a failing validation is data, not an exception. *Discoverability*, a model has only the
schema and its descriptions, so every field is described and the executing one says so in
capitals; the CLI has `--help` and a man-page-shaped usage block. *Latency/context*, MCP
responses are spent from the caller's context window, which makes unbounded output a
correctness bug; output is truncated per-command and per-report with explicit markers so the
model knows it is seeing a partial view rather than silently reasoning from a cut-off log.
*Output*, MCP gets `structuredContent` against a declared `outputSchema` (models parse
structure far more reliably than prose) with Markdown alongside for humans reading transcripts.
- **How supported interfaces remain consistent:** both adapters call `buildReview()` in
`src/core.ts` and render its result; neither reimplements logic. The only intended divergence
is the trust level passed in, and it is a single explicit parameter (`trustLevel`) rather than
scattered conditionals. A behaviour change lands in both by construction.
- **Evidence that would change this decision:** telemetry showing humans invoking the CLI far
more than agents invoke the tool would push me back toward CLI-first. Reports routinely
exceeding the context budget despite truncation would mean the single-response model is wrong
and force streaming or a resource-based design. And if the tool were ever hosted rather than
run locally, `repo_path` accepting arbitrary host paths becomes untenable and the allowlist
stops being sufficient, that would justify dropping command execution from MCP altogether.



## How did you use an AI coding agent?

I used Claude Code, and built the agent harness **first** so it would shape the work rather
than decorate it afterwards. The commit order shows this.

- `CLAUDE.md`, the product decision, the trust-boundary asymmetry, and seven invariants
drawn from the defects themselves (never `exec`, never `console.log` on the MCP path, no
`any` in handlers, validate revspecs, ESM `.js` specifiers, describe every field).
- `.claude/hooks/`, three Node hooks, deliberately `node .mjs` rather than shell one-liners so they behave identically on any OS. `guard-src.mjs` blocks `exec`/`execSync`/`shell: true`, unbounded `execFile` calls, and `console.log` on any MCP-reachable path; `typecheck.mjs` runs `tsc` after every source edit; `run-tests.mjs` refuses to end a turn on a red suite. I verified these fire rather than assuming: pointed `guard-src` at the unfixed `validation.ts` and got exit 2 with the right reason, and at a clean file for exit 0.
- `.claude/skills/`, `mcp-tool-contract`, `safe-subprocess`, `verify-inspector`. Each
encodes a procedure this specific repo got wrong, including the distinction between command
injection and argument injection.
- `.claude/agents/mcp-contract-auditor.md`, a read-only auditor that diffs Zod schema keys
against the keys a handler actually reads. **This is the check that would have caught the
headline bug**, which neither the typechecker nor the test suite did.



## Where did you check, correct, or reject an AI suggestion? (required)

**Corrected, an over-aggressive blocklist the agent proposed, caught by end-to-end testing.**
Hardening `validation.ts`, the agent produced a "defence in depth" guard rejecting any command
containing `[;&|><\`$(){}[]`. It looked responsible and it passed its own unit tests. Running the CLI for real showed it rejecting` node -e "process.exit(7)"`, a perfectly legitimate
command, because of the parentheses.

The reasoning was wrong in a way the tests could not see. Once `execFile` replaces `exec`, there
is no shell, so `(`, `)`, `{`, `}`, `[`, `]` are inert: they are passed through as literal
argument text. Blocking them bought zero security and broke valid input. What *is* worth
flagging is shell **composition**, `;`, `&&`, `||`, `|`, `>`, `<`, ```, `$(`, not because
it is dangerous without a shell, but because it silently does nothing the caller intended.

I replaced it with a quote-aware scanner (`scanCommand`) that flags composition operators only
when they appear **outside** quotes, so `npm test && npm run lint` is refused with an
explanatory message while `npm test -- --grep "a && b"` runs. The lesson I took: a security
control that fails closed on valid input is still a defect, and unit tests written against the
same wrong mental model will happily confirm it. The end-to-end run is what caught it.

**Rejected, a test asserting behaviour the SDK does not have.** I wrote a test asserting that
`callTool` with a missing required `repo_path` *rejects*. It failed: the MCP SDK validates
against the declared schema and returns an `isError` envelope naming the offending field. My
first instinct was to make the code match the test. That was backwards, the SDK's behaviour is
better, because a model sees an actionable message instead of an opaque transport failure. I
corrected the test to assert the real contract.

## Commands used to verify the result, with outcomes

```
npm run typecheck                    exit 0
npm test                             exit 0, 55 passed (5 files)
npm run build                        exit 0, dist/cli.js present (bin now resolves)
```

CLI, against a fixture repo whose path contains a space:

```
inspector review --repo ".../my sample repo" --stdout        exit 0
  → "2 changed file(s)"; "added.txt (added)"; "base.txt → renamed.txt (renamed)"
```

Both the space-in-path and rename defects are visible in that one line: the starter would have
truncated the path at the first space, and would have rendered the rename as a single
tab-joined path labelled "modified".

```
inspector review --repo "..." --validate "node fail.js" --stdout      exit 2
  → Status: FAILED · Exit code: 7 · stdout AND stderr both captured, report still rendered
inspector review --repo "..." --validate "node --version" --stdout    exit 0
inspector review --repo "..." --validate "curl https://example.com"
  → REJECTED: "curl" is not an allowed binary for this caller
```

MCP, spawning the server as a child process and speaking newline-delimited JSON-RPC over real
stdio (not the in-memory transport):

```
initialize → notifications/initialized → tools/call review_repository
  PASS  stdout carried only JSON-RPC (protocol stream uncorrupted)
  PASS  repositoryPath returned == the repo passed in
        (the starter returned the server's own cwd)
  changedFiles: [added.txt (added), base.txt → renamed.txt (renamed)]
  isError: false
```



## A blocker you hit and how you approached it

The MCP tool could not be tested at all: `src/mcp-server.ts` called
`await server.connect(new StdioServerTransport())` at module scope, so merely importing it
hijacked the process's stdio. Any test would have hung.

Rather than test it through a spawned subprocess from the start, slow and awkward to assert on, I separated construction from transport: `createServer()` builds and returns the configured
server, and the stdio bootstrap runs only when the module is the entry point (compared via
`pathToFileURL`, since raw string comparison is unreliable on Windows). Tests then drive a real
client over `InMemoryTransport`, which is fast and exercises the genuine protocol path. I still
wrote the spawned-subprocess smoke test afterwards, because in-memory transport cannot prove
that nothing pollutes stdout, and stdout corruption is the failure mode I most wanted excluded.

## Known limitations and the next three things you would do

Limitations: `repo_path` accepts any host path with no confinement. The allowlist is a speed
bump, not a sandbox, `npm run <script>` still executes whatever `package.json` defines, and I
have said so in `validation.ts` rather than implying more safety than exists. Validations run
sequentially. Truncation is character-based, so a report can still be large in tokens. Untracked
and staged working-tree changes are not reported; only committed diffs against the base ref are.

Next three:

1. **Confine** `repo_path` to a configured set of allowed roots, resolving symlinks, and require
  explicit opt-in for command execution per-root rather than globally.
2. **Report working-tree state**, staged, unstaged, and untracked files, since "what changed"
  is the tool's entire purpose and the current answer is incomplete for the most common case.
3. **Add lint/format tooling and a coverage gate**, then extend the `mcp-contract-auditor` into
  a CI check so schema/handler drift fails the build rather than relying on an agent to run it.



## Approximate focused-work time

- Start: *11:00 am*
- Finish: *12:50 pm*

