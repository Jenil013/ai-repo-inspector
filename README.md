# Repository Inspector

This is a small TypeScript developer tool that inspects changes in a Git
repository, runs optional validation commands, and produces a Markdown report.
It can be used from a command line or exposed to AI clients through MCP.

## Your task

Investigate the repository and improve it as you judge best. The starter works
for a narrow happy path, but production use may expose correctness, safety,
reliability, contract, output, documentation, or testing weaknesses.

You are not expected to finish everything. We care about how you investigate,
prioritize, implement, verify, and explain a meaningful scope.

## Product decision

This tool may be used directly by developers and by AI coding agents. Decide
whether its production interface should be **CLI-first**, **MCP-first**, or
**hybrid**. Implement improvements consistent with your decision.

There is no preferred label. Explain:

- The primary user and execution environment you assumed.
- The trust boundary and allowed capabilities.
- Reliability, discoverability, latency/context, and output-size tradeoffs.
- How the interfaces you continue to advertise stay behaviorally consistent.
- What evidence would change your decision.

## Time and rules

- Maximum **90 focused minutes** within 48 hours of receiving the invitation.
- Use AI coding tools freely. Verify their work and document at least one
  suggestion you corrected or rejected.
- Work in your own repository created from this template.
- Commit as you work and complete `SUBMISSION.md` in your final commit.
- Completion is not required. Accurate scope and verification matter more than
  a large diff.

## Setup

```bash
npm install
npm run typecheck
npm test
```

## CLI

```bash
npm run inspector -- review --repo ./path/to/repo --format markdown
npm run inspector -- review --repo ./path/to/repo --validate "npm test"
npm run inspector -- review --repo "./path with spaces" --format json --stdout
```

The report is written to `review-report.md` (or `review-report.json` for JSON
output); `--stdout` writes it to standard output instead.

| Flag | Meaning |
| --- | --- |
| `--repo <path>` | Repository to inspect. Required. |
| `--base-ref <ref>` | Ref to diff against. Defaults to `origin/HEAD`, then `main`/`master`/`develop`. |
| `--validate <cmd>` | Command to run in the repo. Repeatable. |
| `--format <fmt>` | `markdown` or `json`. |
| `--out <file>` | Output file. |
| `--stdout` | Write the report to stdout. |
| `--allow-any-command` | Permit non-allowlisted validation commands. |

Exit codes: `0` all validations passed · `1` usage error or the repository could
not be inspected · `2` the review ran but something did not pass.

## MCP

Start the stdio server with:

```bash
npm run mcp-server
```

It exposes one tool, `review_repository`:

| Parameter | Type | Meaning |
| --- | --- | --- |
| `repo_path` | string, required | Repository to inspect. |
| `base_ref` | string, optional | Ref to diff against. |
| `validation_commands` | string[], optional | Commands to run. **These execute.** |
| `format` | `"markdown"` \| `"json"`, optional | Rendering of the text block. |

It returns a rendered text block plus `structuredContent` matching the declared
output schema. Failures are returned as `isError` envelopes rather than thrown,
and per-command output and the report as a whole are truncated to bounded sizes.

`validation_commands` is restricted to an allowlist of binaries over MCP, and no
shell is used. The CLI can waive the allowlist with `--allow-any-command`; the
MCP interface never can. See `SUBMISSION.md` for the reasoning.

## Project layout

```text
src/core.ts         shared review orchestration
src/cli.ts          command-line adapter
src/mcp-server.ts   MCP adapter
src/git.ts          Git inspection
src/validation.ts   validation execution
src/report.ts       Markdown report generation
test/               public starter tests
```

When finished, submit via **Security → Report a vulnerability** on this
repo — see `SECURITY.md` for exactly what to include. Do not reply by email;
that submission channel is not monitored.