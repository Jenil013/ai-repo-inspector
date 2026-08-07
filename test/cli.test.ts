import { describe, expect, it } from "vitest";
import { parseArgs, UsageError } from "../src/cli.js";

describe("parseArgs", () => {
  it("keeps repository paths containing spaces intact", () => {
    // The starter did `argv[++index]?.split(" ")[0]`, which silently turned
    // "C:\My Projects\app" into "C:\My" — a guaranteed failure on Windows and macOS.
    const args = parseArgs(["review", "--repo", "C:\\My Projects\\app"]);
    expect(args.repositoryPath).toBe("C:\\My Projects\\app");
  });

  it("collects repeated --validate flags", () => {
    const args = parseArgs(["review", "--repo", ".", "--validate", "npm test", "--validate", "tsc"]);
    expect(args.validations).toEqual(["npm test", "tsc"]);
  });

  it("throws instead of pushing undefined when a flag value is missing", () => {
    // Without a bounds check this pushed `undefined` into a string[] and reached
    // the executor — a type lie that `strict` did not catch.
    expect(() => parseArgs(["review", "--repo", ".", "--validate"])).toThrow(UsageError);
    expect(() => parseArgs(["review", "--repo"])).toThrow(UsageError);
  });

  it("validates the format instead of casting it", () => {
    expect(() => parseArgs(["review", "--repo", ".", "--format", "yaml"])).toThrow(UsageError);
    expect(parseArgs(["review", "--repo", ".", "--format", "json"]).format).toBe("json");
  });

  it("rejects unknown options rather than ignoring them", () => {
    expect(() => parseArgs(["review", "--repos", "."])).toThrow(UsageError);
  });

  it("defaults to an untrusted trust level", () => {
    expect(parseArgs(["review", "--repo", "."]).trustLevel).toBe("untrusted");
  });

  it("opts into arbitrary commands only with an explicit flag", () => {
    const args = parseArgs(["review", "--repo", ".", "--allow-any-command"]);
    expect(args.trustLevel).toBe("trusted");
  });

  it("switches the default output file when format is json", () => {
    expect(parseArgs(["review", "--repo", ".", "--format", "json"]).out).toBe("review-report.json");
    expect(parseArgs(["review", "--repo", ".", "--format", "json", "--out", "x.json"]).out).toBe("x.json");
  });
});
