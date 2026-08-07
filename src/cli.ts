#!/usr/bin/env node
import { writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { reviewRepository } from "./core.js";
import type { ReportFormat, TrustLevel } from "./types.js";

export type Args = {
  command: string;
  repositoryPath?: string;
  baseRef?: string;
  format: ReportFormat;
  out: string;
  stdout: boolean;
  help: boolean;
  trustLevel: TrustLevel;
  validations: string[];
};

export class UsageError extends Error {}

const USAGE = `inspector review --repo <path> [options]

Options:
  --repo <path>          Repository to inspect (required).
  --base-ref <ref>       Ref to diff against. Defaults to the repo's default branch.
  --validate <command>   Command to run in the repo. Repeatable.
  --format <fmt>         markdown | json. Default: markdown.
  --out <file>           Output file. Default: review-report.md.
  --stdout               Write the report to stdout instead of a file.
  --allow-any-command    Permit non-allowlisted validation commands.
                         Safe here because you already have a shell; the MCP
                         interface never grants this.
  -h, --help             Show this message.

Exit codes:
  0  every validation passed
  1  usage error, or the repository could not be inspected
  2  the review ran, but at least one validation did not pass`;

function requireValue(argv: string[], index: number, flag: string): string {
  const value = argv[index];
  if (value === undefined) throw new UsageError(`${flag} requires a value.`);
  return value;
}

export function parseArgs(argv: string[]): Args {
  const args: Args = {
    command: argv[0] ?? "",
    format: "markdown",
    out: "review-report.md",
    stdout: false,
    help: false,
    trustLevel: "untrusted",
    validations: [],
  };

  for (let index = 1; index < argv.length; index++) {
    const token = argv[index];
    switch (token) {
      case "--repo":
        // The starter did `argv[++index]?.split(" ")[0]` here, silently truncating
        // any path containing a space. argv is already de-quoted by the shell.
        args.repositoryPath = requireValue(argv, ++index, "--repo");
        break;
      case "--base-ref":
        args.baseRef = requireValue(argv, ++index, "--base-ref");
        break;
      case "--validate":
        args.validations.push(requireValue(argv, ++index, "--validate"));
        break;
      case "--out":
        args.out = requireValue(argv, ++index, "--out");
        break;
      case "--format": {
        const value = requireValue(argv, ++index, "--format");
        if (value !== "markdown" && value !== "json") {
          throw new UsageError(`Unknown format ${JSON.stringify(value)}. Expected markdown or json.`);
        }
        args.format = value;
        break;
      }
      case "--stdout":
        args.stdout = true;
        break;
      case "--allow-any-command":
        args.trustLevel = "trusted";
        break;
      case "-h":
      case "--help":
        args.help = true;
        break;
      default:
        // Silently ignoring unknown flags turns a typo into a confusing usage error.
        throw new UsageError(`Unknown option ${JSON.stringify(token)}.`);
    }
  }

  if (args.format === "json" && args.out === "review-report.md") {
    args.out = "review-report.json";
  }
  return args;
}

export async function main(argv: string[]): Promise<number> {
  let args: Args;
  try {
    args = parseArgs(argv);
  } catch (error) {
    console.error(`${(error as Error).message}\n\n${USAGE}`);
    return 1;
  }

  if (args.help || args.command === "help") {
    console.log(USAGE);
    return 0;
  }
  if (args.command !== "review" || !args.repositoryPath) {
    console.error(`${USAGE}`);
    return 1;
  }

  let outcome;
  try {
    outcome = await reviewRepository({
      repositoryPath: args.repositoryPath,
      baseRef: args.baseRef,
      validationCommands: args.validations,
      format: args.format,
      trustLevel: args.trustLevel,
    });
  } catch (error) {
    console.error(`Could not review the repository: ${(error as Error).message}`);
    return 1;
  }

  if (args.stdout) {
    console.log(outcome.text);
  } else {
    try {
      writeFileSync(args.out, outcome.text, "utf8");
    } catch (error) {
      console.error(`Could not write ${args.out}: ${(error as Error).message}`);
      return 1;
    }
    console.error(`Review report written to ${args.out}`);
  }

  // Exit code reflects the outcome so this is usable in CI. The starter always
  // exited 0, even when validations failed.
  const notPassing = outcome.report.validationResults.filter((r) => r.status !== "passed");
  return notPassing.length > 0 ? 2 : 0;
}

// Only run when invoked as the entry point, so tests can import parseArgs/main.
// pathToFileURL normalises Windows drive letters and separators; comparing raw
// strings does not.
const entry = process.argv[1];
const isDirectRun = entry !== undefined && import.meta.url === pathToFileURL(entry).href;

if (isDirectRun) {
  main(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error: unknown) => {
      console.error("Fatal error:", error instanceof Error ? error.message : error);
      process.exitCode = 1;
    });
}
