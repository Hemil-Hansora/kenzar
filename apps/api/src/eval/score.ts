import type { FindingCandidate } from "@repo/shared";
import type { ExpectedFinding } from "./cases";

export const SCORING_VERSION = "one-to-one-v1";
export const LINE_TOLERANCE = 3;

export type Prediction = Pick<
  FindingCandidate,
  "path" | "category" | "severity" | "line" | "endLine" | "title"
>;

function distance(prediction: Prediction, expected: ExpectedFinding) {
  return Math.max(
    0,
    expected.startLine - (prediction.endLine ?? prediction.line),
    prediction.line - expected.endLine,
  );
}

export function scoreFindings(expected: ExpectedFinding[], predicted: Prediction[]) {
  const eligible = predicted.map((prediction) =>
    expected
      .map((label, index) => ({ index, label, gap: distance(prediction, label) }))
      .filter(
        ({ label, gap }) =>
          label.path === prediction.path &&
          label.category === prediction.category &&
          gap <= LINE_TOLERANCE,
      )
      .toSorted(
        (a, b) =>
          a.gap - b.gap ||
          Number(b.label.severity === prediction.severity) -
            Number(a.label.severity === prediction.severity),
      ),
  );

  const predictionByLabel = new Map<number, number>();
  // Reassign an earlier match when it can move to another label.
  function match(predictionIndex: number, visited: Set<number>): boolean {
    for (const { index } of eligible[predictionIndex]!) {
      if (visited.has(index)) continue;
      visited.add(index);
      const previous = predictionByLabel.get(index);
      if (previous === undefined || match(previous, visited)) {
        predictionByLabel.set(index, predictionIndex);
        return true;
      }
    }
    return false;
  }
  predicted.forEach((_, index) => match(index, new Set()));
  const matchedPredictions = new Set(predictionByLabel.values());

  return {
    matches: [...predictionByLabel]
      .toSorted(([a], [b]) => a - b)
      .map(([label, prediction]) => ({
        expected: expected[label]!,
        predicted: predicted[prediction]!,
      })),
    missed: expected.filter((_, index) => !predictionByLabel.has(index)),
    unexpected: predicted.filter((_, index) => !matchedPredictions.has(index)),
  };
}

export function ratio(numerator: number, denominator: number) {
  return denominator === 0 ? null : numerator / denominator;
}
