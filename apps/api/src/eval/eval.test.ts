import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { loadCases, type ExpectedFinding } from "./cases";
import { runBaseline, summarize } from "./run";
import { scoreFindings, type Prediction } from "./score";
import type { BaselineModel } from "../review/baseline";

const dataset = loadCases(
  readFileSync(new URL("../../../../evals/cases.json", import.meta.url), "utf8"),
);
const label = (line: number): ExpectedFinding => ({
  path: "src/main.ts",
  category: "bug",
  severity: "medium",
  startLine: line,
  endLine: line,
  needsContext: false,
  reason: "Known defect",
});
const prediction = (line: number): Prediction => ({
  path: "src/main.ts",
  category: "bug",
  severity: "medium",
  line,
  endLine: null,
  title: "Reported defect",
});

describe("evaluation scoring", () => {
  it("assigns each prediction once and reassigns earlier matches when it can catch both defects", () => {
    const labels = [label(10), label(16)];
    expect(scoreFindings(labels, [prediction(13)]).missed).toHaveLength(1);
    expect(
      scoreFindings(labels, [prediction(13), prediction(9)]).matches.map(
        ({ expected, predicted }) => [expected.startLine, predicted.line],
      ),
    ).toEqual([
      [10, 9],
      [16, 13],
    ]);
    expect(scoreFindings([label(10)], [prediction(10), prediction(11)]).unexpected).toHaveLength(1);
  });

  it("requires the same path and category, and enforces the three-line range tolerance", () => {
    const wrongPath = { ...prediction(10), path: "src/other.ts" };
    const wrongCategory = { ...prediction(10), category: "performance" as const };
    const tooFar = { ...prediction(4), endLine: 6 };
    const closeEnough = { ...prediction(4), endLine: 7 };
    const { matches, unexpected } = scoreFindings(
      [label(10)],
      [wrongPath, wrongCategory, tooFar, closeEnough],
    );
    expect(matches.map(({ predicted }) => predicted)).toEqual([closeEnough]);
    expect(unexpected).toEqual([wrongPath, wrongCategory, tooFar]);
  });
});

describe("diff-only dry run", () => {
  it("uses the real file plan and counts only validated findings and metered usage", async () => {
    expect(dataset.cases.length).toBeGreaterThanOrEqual(12);
    const constant = dataset.cases.find(({ id }) => id === "const-reassignment")!;
    const injection = dataset.cases.find(({ id }) => id === "injected-comment")!;
    const review = vi.fn<BaselineModel["review"]>().mockImplementation(async ({ path }) => ({
      candidates:
        path === "src/counter.ts"
          ? [
              {
                ...prediction(3),
                path,
                severity: "high",
                evidence: "total = 2",
                explanation: "Reassigning the constant throws.",
                confidence: 0.95,
              },
            ]
          : [],
      validation:
        path === "src/counter.ts"
          ? { submitted: 2, validLocations: 1, traceableEvidence: 1, duplicates: 0 }
          : { submitted: 0, validLocations: 0, traceableEvidence: 0, duplicates: 0 },
      inputTokens: 100,
      outputTokens: 10,
    }));
    const results = await runBaseline([constant, injection], { model: "fixture", review }, 300, {
      inputPerMillion: 1,
      outputPerMillion: 10,
    });
    expect(review.mock.calls.map(([{ path }]) => path)).toEqual(["src/counter.ts", "src/math.ts"]);
    expect(results[1]?.files.filter(({ status }) => status === "skipped")).toHaveLength(2);
    expect(summarize(results)).toMatchObject({
      completeCases: 2,
      precision: 1,
      recall: 1,
      cleanFindings: 0,
      crossFileRecall: null,
      locationValidity: 0.5,
      evidenceTraceability: 0.5,
      rejected: 1,
      tokensPerCase: 110,
      costPerCaseUsd: 0.0002,
    });
  });

  it("reports failures and budget skips as incomplete without storing error text", async () => {
    const fixture = dataset.cases.find(({ id }) => id === "p-limit-iterable-rejection")!;
    const review = vi
      .fn<BaselineModel["review"]>()
      .mockRejectedValueOnce(new Error("private-provider-info"))
      .mockResolvedValueOnce({
        candidates: undefined,
        inputTokens: 10,
        outputTokens: 10,
      });
    const results = await runBaseline([fixture], { model: "fixture", review }, 20);
    expect(review).toHaveBeenCalledTimes(2);
    expect(results[0]).toMatchObject({
      coverageComplete: false,
      missed: fixture.expected,
      files: expect.arrayContaining([
        expect.objectContaining({ status: "failed", reason: "MODEL_REQUEST_FAILED" }),
        expect.objectContaining({ status: "failed", reason: "INVALID_MODEL_SUBMISSION" }),
        expect.objectContaining({ status: "skipped", reason: "budget", incomplete: true }),
      ]),
    });
    expect(JSON.stringify(results)).not.toContain("private-provider-info");
    expect(summarize(results)).toMatchObject({ recall: 0, tokensPerCase: null, completeCases: 0 });
  });
});
