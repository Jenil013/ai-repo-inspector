import { afterAll, describe, expect, it } from "vitest";
import { assertValidRevSpec, changedFiles, GitError, parseNameStatus } from "../src/git.js";
import { cleanupRepos, makeRepo } from "./helpers/repo.js";

afterAll(() => cleanupRepos());

describe("parseNameStatus", () => {
  it("maps the simple status codes", () => {
    const files = parseNameStatus("A\tadded.ts\nM\tmodified.ts\nD\tdeleted.ts");
    expect(files).toEqual([
      { path: "added.ts", status: "added" },
      { path: "modified.ts", status: "modified" },
      { path: "deleted.ts", status: "deleted" },
    ]);
  });

  it("parses renames into two distinct paths", () => {
    // The starter compared the whole code against "A"/"D", so "R100" fell through
    // to "modified" and both filenames were tab-joined into one bogus path.
    const files = parseNameStatus("R100\tsrc/old.ts\tsrc/new.ts");
    expect(files).toEqual([
      { path: "src/new.ts", previousPath: "src/old.ts", status: "renamed" },
    ]);
  });

  it("parses copies", () => {
    const files = parseNameStatus("C75\tsrc/a.ts\tsrc/b.ts");
    expect(files[0]?.status).toBe("copied");
    expect(files[0]?.path).toBe("src/b.ts");
  });

  it("maps typechange and unmerged rather than collapsing them", () => {
    const files = parseNameStatus("T\tlink.ts\nU\tconflict.ts");
    expect(files[0]?.status).toBe("typechange");
    expect(files[1]?.status).toBe("unmerged");
  });

  it("tolerates CRLF line endings", () => {
    const files = parseNameStatus("A\tadded.ts\r\nM\tmodified.ts\r");
    expect(files[0]?.path).toBe("added.ts");
    expect(files[1]?.path).toBe("modified.ts");
  });

  it("ignores blank lines", () => {
    expect(parseNameStatus("\n\n")).toEqual([]);
  });
});

describe("assertValidRevSpec", () => {
  it("accepts ordinary refs", () => {
    for (const ref of ["main", "master", "v1.2.0", "release/2024", "a1b2c3d", "HEAD"]) {
      expect(() => assertValidRevSpec(ref)).not.toThrow();
    }
  });

  it("rejects refs that git would parse as options", () => {
    // execFile stops shell injection but NOT argument injection: a leading dash
    // makes git treat the value as a flag rather than a revision.
    for (const ref of ["--output=/tmp/x", "-n", "--ext-diff"]) {
      expect(() => assertValidRevSpec(ref)).toThrow(GitError);
    }
  });

  it("rejects range syntax and empty values", () => {
    expect(() => assertValidRevSpec("main..HEAD")).toThrow(GitError);
    expect(() => assertValidRevSpec("")).toThrow(GitError);
  });
});

describe("changedFiles", () => {
  it("finds files changed against the default branch", () => {
    const dir = makeRepo();
    const files = changedFiles(dir);
    expect(files).toEqual([{ path: "added.txt", status: "added" }]);
  });

  it("works when the repository path contains a space", () => {
    const dir = makeRepo("my repo");
    expect(dir).toContain(" ");
    expect(changedFiles(dir)).toEqual([{ path: "added.txt", status: "added" }]);
  });

  it("accepts an explicit base ref", () => {
    const dir = makeRepo();
    expect(changedFiles(dir, "main")).toEqual([{ path: "added.txt", status: "added" }]);
  });

  it("reports a missing base ref actionably", () => {
    const dir = makeRepo();
    expect(() => changedFiles(dir, "no-such-branch")).toThrow(/does not exist/);
  });

  it("reports a non-repository path actionably", () => {
    expect(() => changedFiles(process.cwd() + "/does-not-exist-xyz")).toThrow(GitError);
  });
});
