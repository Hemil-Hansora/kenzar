import { describe, expect, it } from "vitest";
import { isChangedRightRange, parseFilePatch } from "./diff";

describe("GitHub file patches", () => {
  it("maps CRLF, context, deletions, and multiple hunks to the head side", () => {
    const patch = [
      "@@ -1,3 +1,4 @@ function example()",
      " context",
      "-old",
      "+first",
      "+second",
      " ",
      "@@ -10 +11 @@",
      "-removed",
      "\\ No newline at end of file",
      "+added",
      "\\ No newline at end of file",
      "",
    ].join("\r\n");
    const result = parseFilePatch({ patch, additions: 3, deletions: 2 });
    expect(result).toMatchObject({
      status: "parsed",
      patch,
      rightLines: new Set([1, 2, 3, 4, 11]),
      changedLines: new Set([2, 3, 11]),
      hunks: [
        { oldStart: 1, newStart: 1, newCount: 4 },
        { oldStart: 10, newStart: 11 },
      ],
    });
    expect(isChangedRightRange(result, 2, 3)).toBe(true);
    expect(isChangedRightRange(result, 11)).toBe(true);
    expect(isChangedRightRange(result, 1)).toBe(false);
    expect(isChangedRightRange(result, 3, 4)).toBe(false);
    expect(isChangedRightRange(result, 3, 11)).toBe(false);
    expect(isChangedRightRange(result, 11, 2)).toBe(false);
  });

  it("maps new files from line 1 and rejects comments on deleted-only files", () => {
    const added = parseFilePatch({ patch: "@@ -0,0 +1,2 @@\n+a\n+b", additions: 2, deletions: 0 });
    const deleted = parseFilePatch({
      patch: "@@ -1,2 +0,0 @@\n-a\n-b",
      additions: 0,
      deletions: 2,
    });
    expect(isChangedRightRange(added, 1, 2)).toBe(true);
    expect(deleted).toMatchObject({ status: "parsed", rightLines: new Set() });
    expect(isChangedRightRange(deleted, 1)).toBe(false);
  });

  it.each([undefined, "", " "])(
    "marks an unavailable binary or rename-only patch as missing",
    (patch) => {
      expect(parseFilePatch({ patch, additions: 0, deletions: 0 })).toEqual({ status: "missing" });
    },
  );

  it.each([
    "@@ -1 +1,2 @@\n-old\n+new",
    "@@ -1 +1 @@\n-old\n+new\n+extra",
    "@@ -1 +0 @@\n-old\n+new",
    "@@ -1 +1 @@\n\\ No newline at end of file\n-old\n+new",
    "@@ -1 +1 @@\n-old\n+new\n@@ -1 +1 @@\n-no\n+yes",
  ])("rejects malformed, overlapping, or truncated hunks", (patch) => {
    expect(parseFilePatch({ patch, additions: 1, deletions: 1 })).toEqual({ status: "invalid" });
  });

  it("rejects a complete-looking hunk if GitHub reports more changes", () => {
    expect(
      parseFilePatch({ patch: "@@ -1 +1 @@\n-old\n+new", additions: 2, deletions: 2 }),
    ).toEqual({ status: "invalid" });
  });

  it("keeps GitHub line numbers for large patches", () => {
    const added = Array.from({ length: 800 }, (_, line) => `+line ${line + 1}`);
    const result = parseFilePatch({
      patch: ["@@ -0,0 +1,800 @@", ...added].join("\n"),
      additions: added.length,
      deletions: 0,
    });
    expect(isChangedRightRange(result, 799, 800)).toBe(true);
    expect(isChangedRightRange(result, 800, Number.MAX_SAFE_INTEGER)).toBe(false);
  });
});
