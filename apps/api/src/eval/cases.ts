import { createHash } from "node:crypto";
import { findingCandidateSchema } from "@repo/shared";
import { z } from "zod";
import { isChangedRightRange, parseFilePatch } from "../github/pull-requests/diff";

const line = z.number().int().positive();
const filePath = z.string().min(1).max(1024);
const sha = z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/);
const expectedSchema = z.strictObject({
  path: filePath,
  category: findingCandidateSchema.shape.category,
  severity: findingCandidateSchema.shape.severity,
  startLine: line,
  endLine: line,
  needsContext: z.boolean(),
  reason: z.string().min(1),
});

const caseSetSchema = z.strictObject({
  version: z.string().min(1),
  cases: z
    .array(
      z.strictObject({
        id: z.string().regex(/^[a-z0-9-]+$/),
        repo: z.string().min(1),
        kind: z.enum(["planted", "real", "clean", "insufficient"]),
        baseSha: sha,
        headSha: sha,
        source: z.url().optional(),
        fix: z.url().optional(),
        files: z
          .array(
            z.strictObject({
              filename: filePath,
              status: z.enum(["modified", "added", "removed"]),
              additions: z.number().int().nonnegative(),
              deletions: z.number().int().nonnegative(),
              patch: z.string().max(250_000),
            }),
          )
          .min(1),
        context: z.record(filePath, z.string()),
        expected: z.array(expectedSchema),
        mustNotFlag: z.array(filePath),
      }),
    )
    .min(1),
});

export type ExpectedFinding = z.output<typeof expectedSchema>;

export function loadCases(text: string) {
  const { version, cases } = caseSetSchema.parse(JSON.parse(text));
  if (new Set(cases.map(({ id }) => id)).size !== cases.length) {
    throw new Error("Evaluation case IDs must be unique.");
  }
  return {
    version,
    digest: createHash("sha256").update(text).digest("hex"),
    cases: cases.map(({ files, ...fixture }) => {
      const changed = files.map((file) => ({
        ...file,
        page: 1,
        sha: file.status === "removed" ? fixture.baseSha : fixture.headSha,
        diff: parseFilePatch(file),
      }));
      const diffs = new Map(changed.map(({ filename, diff }) => [filename, diff]));
      if (diffs.size !== files.length || changed.some(({ diff }) => diff.status !== "parsed")) {
        throw new Error("Evaluation files must have unique paths and complete diffs.");
      }
      if (
        (fixture.kind === "real" && (!fixture.source || !fixture.fix)) ||
        (fixture.kind === "clean" || fixture.kind === "insufficient") !==
          (fixture.expected.length === 0) ||
        fixture.mustNotFlag.some((file) => !diffs.has(file)) ||
        fixture.expected.some(({ path, startLine, endLine }) => {
          const diff = diffs.get(path);
          return (
            !diff ||
            fixture.mustNotFlag.includes(path) ||
            !isChangedRightRange(diff, startLine, endLine)
          );
        })
      ) {
        throw new Error("Invalid evaluation labels or source information.");
      }
      return { ...fixture, files: changed };
    }),
  };
}
