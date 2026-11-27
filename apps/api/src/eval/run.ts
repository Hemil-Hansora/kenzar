import { performance } from "node:perf_hooks";
import { findingCandidateSchema, reviewSettingsSnapshotSchema } from "@repo/shared";
import type { loadCases } from "./cases";
import type { BaselineModel } from "../review/baseline";
import { planFiles } from "../review/eligibility";
import { ratio, scoreFindings, type Prediction } from "./score";

export const evalSettings = reviewSettingsSnapshotSchema.parse({
  enabledCategories: findingCandidateSchema.shape.category.options,
  minPublishSeverity: "medium",
  mergeBlockingSeverity: "critical",
  confidenceHigh: 0.85,
  confidenceMedium: 0.7,
  ignoredPaths: [],
  customInstructions: null,
  autoReview: true,
  version: 1,
});

type Case = ReturnType<typeof loadCases>["cases"][number];
type FileResult = { path: string } & (
  | { status: "skipped"; reason: string; incomplete: boolean }
  | { status: "failed"; reason: "MODEL_REQUEST_FAILED" | "INVALID_MODEL_SUBMISSION" }
  | { status: "reviewed" }
);
type Rates = { inputPerMillion: number; outputPerMillion: number };

export async function runBaseline(
  cases: Case[],
  model: BaselineModel,
  tokenBudget: number,
  rates?: Rates,
) {
  const results = [];
  for (const fixture of cases) {
    const started = performance.now();
    const files: FileResult[] = [];
    const predicted: Prediction[] = [];
    const responseModels = new Set<string>();
    const validation = {
      submitted: 0,
      validLocations: 0,
      traceableEvidence: 0,
      duplicates: 0,
      rejected: 0,
    };
    let modelCalls = 0;
    let meteredCalls = 0;
    let inputTokens = 0;
    let outputTokens = 0;
    const changedFiles = new Map(fixture.files.map((file) => [file.filename, file]));

    for (const task of planFiles(fixture.files, evalSettings.ignoredPaths)) {
      const path = task.filePath;
      const diff = changedFiles.get(path)?.diff;
      if (task.skipReason || diff?.status !== "parsed") {
        files.push({
          path,
          status: "skipped",
          reason: task.skipReason ?? "no_patch",
          incomplete: task.contextManifest.coverageIncomplete || !diff,
        });
        continue;
      }
      if (inputTokens + outputTokens >= tokenBudget) {
        files.push({ path, status: "skipped", reason: "budget", incomplete: true });
        continue;
      }

      modelCalls++;
      const outcome = await model.review({ path, diff, settings: evalSettings }).catch(() => null);
      if (outcome?.responseModel) responseModels.add(outcome.responseModel);
      if (outcome?.inputTokens !== undefined && outcome.outputTokens !== undefined) meteredCalls++;
      inputTokens += outcome?.inputTokens ?? 0;
      outputTokens += outcome?.outputTokens ?? 0;
      if (!outcome?.candidates) {
        files.push({
          path,
          status: "failed",
          reason: outcome ? "INVALID_MODEL_SUBMISSION" : "MODEL_REQUEST_FAILED",
        });
        continue;
      }

      if (outcome.validation) {
        validation.submitted += outcome.validation.submitted;
        validation.validLocations += outcome.validation.validLocations;
        validation.traceableEvidence += outcome.validation.traceableEvidence;
        validation.duplicates += outcome.validation.duplicates;
        validation.rejected += outcome.validation.submitted - outcome.candidates.length;
      }
      for (const finding of outcome.candidates) {
        const { path: findingPath, category, severity, line, endLine, title } = finding;
        predicted.push({ path: findingPath, category, severity, line, endLine, title });
      }
      files.push({ path, status: "reviewed" });
    }

    const score = scoreFindings(fixture.expected, predicted);
    results.push({
      id: fixture.id,
      kind: fixture.kind,
      repo: fixture.repo,
      baseSha: fixture.baseSha,
      headSha: fixture.headSha,
      source: fixture.source,
      fix: fixture.fix,
      ...score,
      forbiddenPathFindings: predicted.filter(({ path }) => fixture.mustNotFlag.includes(path)),
      coverageComplete: files.every(
        (file) => file.status === "reviewed" || (file.status === "skipped" && !file.incomplete),
      ),
      files,
      responseModels: [...responseModels],
      validation,
      modelCalls,
      meteredCalls,
      inputTokens,
      outputTokens,
      durationMs: Math.round(performance.now() - started),
      costUsd:
        rates && meteredCalls === modelCalls
          ? (inputTokens * rates.inputPerMillion + outputTokens * rates.outputPerMillion) /
            1_000_000
          : null,
    });
  }
  return results;
}

export function summarize(results: Awaited<ReturnType<typeof runBaseline>>) {
  const sum = (count: (result: (typeof results)[number]) => number) =>
    results.reduce((total, result) => total + count(result), 0);
  const matches = results.flatMap((result) => result.matches);
  const missed = results.flatMap((result) => result.missed);
  const unexpected = results.flatMap((result) => result.unexpected);
  const matchedPredictions = matches.map((match) => match.predicted);
  const matchedLabels = matches.map((match) => match.expected);
  const predictions = [...matchedPredictions, ...unexpected];
  const labels = [...matchedLabels, ...missed];

  // Precision uses the reported bucket. Recall uses the hand-labeled bucket.
  const by = (key: "category" | "severity", values: readonly string[]) =>
    Object.fromEntries(
      values.map((value) => {
        const count = (findings: { [K in typeof key]: string }[]) =>
          findings.filter((finding) => finding[key] === value).length;
        return [
          value,
          {
            precision: ratio(count(matchedPredictions), count(predictions)),
            recall: ratio(count(matchedLabels), count(labels)),
            predicted: count(predictions),
            expected: count(labels),
          },
        ];
      }),
    );

  const clean = results.filter(({ kind }) => kind === "clean");
  const submitted = sum(({ validation }) => validation.submitted);
  const tokens = sum(({ inputTokens, outputTokens }) => inputTokens + outputTokens);
  const modelCalls = sum((result) => result.modelCalls);
  const meteredCalls = sum((result) => result.meteredCalls);
  const durations = results.map(({ durationMs }) => durationMs).toSorted((a, b) => a - b);
  const percentile = (p: number) => durations[Math.ceil(durations.length * p) - 1] ?? null;
  return {
    cases: results.length,
    completeCases: results.filter(({ coverageComplete }) => coverageComplete).length,
    matched: matches.length,
    missed: missed.length,
    unexpected: unexpected.length,
    precision: ratio(matches.length, predictions.length),
    recall: ratio(matches.length, labels.length),
    byCategory: by("category", findingCandidateSchema.shape.category.options),
    bySeverity: by("severity", findingCandidateSchema.shape.severity.options),
    crossFileRecall: ratio(
      matchedLabels.filter(({ needsContext }) => needsContext).length,
      labels.filter(({ needsContext }) => needsContext).length,
    ),
    cleanFindings: clean.reduce((total, result) => total + result.unexpected.length, 0),
    cleanFalsePositiveRate: ratio(
      clean.filter((result) => result.unexpected.length > 0).length,
      clean.length,
    ),
    forbiddenPathFindings: sum(({ forbiddenPathFindings }) => forbiddenPathFindings.length),
    submitted,
    rejected: sum(({ validation }) => validation.rejected),
    locationValidity: ratio(
      sum(({ validation }) => validation.validLocations),
      submitted,
    ),
    evidenceTraceability: ratio(
      sum(({ validation }) => validation.traceableEvidence),
      submitted,
    ),
    duplicateRate: ratio(
      sum(({ validation }) => validation.duplicates),
      submitted,
    ),
    modelCalls,
    meteredCalls,
    tokens,
    tokensPerCase: meteredCalls === modelCalls ? ratio(tokens, results.length) : null,
    p50Ms: percentile(0.5),
    p95Ms: percentile(0.95),
    costPerCaseUsd: results.every(({ costUsd }) => costUsd !== null)
      ? ratio(
          sum(({ costUsd }) => costUsd ?? 0),
          results.length,
        )
      : null,
  };
}
