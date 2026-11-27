import type { FindingCandidate, reviewSettingsSnapshotSchema } from "@repo/shared";
import type { z } from "zod";

export const BASELINE_POLICY_VERSION = "baseline-v2";

const severityRank = { low: 0, medium: 1, high: 2, critical: 3 };
const MAX_INLINE_COMMENTS = 15;

export function selectBaselineComments(
  candidates: FindingCandidate[],
  settings: z.output<typeof reviewSettingsSnapshotSchema>,
  isDuplicate: (finding: FindingCandidate) => boolean,
) {
  const eligible = candidates
    .filter(
      (finding) =>
        settings.enabledCategories.includes(finding.category) &&
        severityRank[finding.severity] >= severityRank[settings.minPublishSeverity] &&
        finding.confidence >= settings.confidenceMedium,
    )
    .toSorted(
      (a, b) => severityRank[b.severity] - severityRank[a.severity] || b.confidence - a.confidence,
    );
  const needsVerification = eligible.some(
    ({ confidence, severity }) =>
      severity === "high" ||
      severity === "critical" ||
      (severity === "medium" && confidence < settings.confidenceHigh),
  );
  const actionable = eligible.filter(
    ({ severity, confidence }) =>
      (severity === "medium" || severity === "low") && confidence >= settings.confidenceHigh,
  );
  const comments = actionable
    .filter((finding) => !isDuplicate(finding))
    .slice(0, MAX_INLINE_COMMENTS);
  return { needsVerification, actionableCount: actionable.length, comments };
}
