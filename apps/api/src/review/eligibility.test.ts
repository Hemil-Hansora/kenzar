import { describe, expect, it } from "vitest";
import { parseFilePatch } from "../github/pull-requests/diff";
import { planFiles } from "./eligibility";

function changedFile(filename: string, additions: number, line = "const value = 1;") {
  const patch = [`@@ -0,0 +1,${additions} @@`, ...Array<string>(additions).fill(`+${line}`)].join(
    "\n",
  );
  return {
    filename,
    page: 1,
    status: "added" as const,
    sha: "f".repeat(40),
    additions,
    deletions: 0,
    diff: parseFilePatch({ additions, deletions: 0, patch }),
  };
}

describe("baseline file eligibility", () => {
  it("queues up to 25 usable files by changed-line count and records every over-limit file", () => {
    const files = [
      changedFile("small.ts", 1),
      ...Array.from({ length: 25 }, (_, i) => changedFile(`folder/${i}.ts`, 2)),
      changedFile("huge.ts", 600),
      changedFile("huge-line.ts", 1, " ".repeat(200_001)),
    ];
    const planned = planFiles(files, []);
    expect(planned.filter(({ status }) => status === "queued")).toHaveLength(25);
    expect(planned.filter(({ status }) => status === "skipped")).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ filePath: "small.ts", skipReason: "pr_too_large" }),
        expect.objectContaining({ filePath: "huge.ts", skipReason: "patch_too_large" }),
        expect.objectContaining({ filePath: "huge-line.ts", skipReason: "patch_too_large" }),
      ]),
    );
  });
});
