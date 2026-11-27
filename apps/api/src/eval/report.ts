import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { configuredBaseline } from "../review/configured-baseline";
import type { runBaseline, summarize } from "./run";

type Report = {
  mode: "baseline";
  publication: "dry-run";
  startedAt: string;
  model: string;
  gateway: string;
  options: NonNullable<ReturnType<typeof configuredBaseline>>["options"];
  tokenBudget: number;
  promptVersion: string;
  caseSetVersion: string;
  caseSetSha256: string;
  scoringVersion: string;
  lineTolerance: number;
  ratesUsdPerMillion: Parameters<typeof runBaseline>[3] | null;
  summary: ReturnType<typeof summarize>;
  cases: Awaited<ReturnType<typeof runBaseline>>;
};

const percent = (value: number | null) => (value === null ? "—" : `${(value * 100).toFixed(1)}%`);
const number = (value: number | null) =>
  value === null ? "—" : value.toLocaleString("en-US", { maximumFractionDigits: 1 });
const plain = (value: string) =>
  value
    .replace(/\s+/g, " ")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/[\\`*_[\]|!]/g, "\\$&");

export async function writeReport(directory: string, report: Report) {
  const { summary } = report;
  const cost = summary.costPerCaseUsd === null ? "—" : `$${summary.costPerCaseUsd.toFixed(6)}`;
  const models = [...new Set(report.cases.flatMap(({ responseModels }) => responseModels))];
  const markdown = [
    "# Diff-only baseline evaluation",
    "",
    `- Run recorded at ${report.startedAt}`,
    `- Configured model ${plain(report.model)} via ${plain(report.gateway)} (${report.options.apiMode})`,
    `- Model IDs returned by the provider: ${models.map(plain).join(", ") || "unavailable"}`,
    `- Temperature ${report.options.temperature ?? "provider default"}, output limit ${report.options.maxOutputTokens} tokens, timeout ${report.options.timeoutMs} ms, per-case budget ${report.tokenBudget} tokens`,
    `- Prompt ${report.promptVersion}, cases ${report.caseSetVersion}, scoring ${report.scoringVersion} (±${report.lineTolerance} lines)`,
    `- Case set SHA-256 \`${report.caseSetSha256}\``,
    `- Complete coverage for ${summary.completeCases}/${summary.cases} cases. Metered ${summary.meteredCalls}/${summary.modelCalls} model calls.`,
    "- Scored validated candidates before publication policy. Each model call allows one finding submission.",
    "- Indexing, retrieval, and verification are outside this mode.",
    "",
    "| Mode | Precision | Recall | Cross-file recall | Clean PR findings | Tokens per case | p50 ms | p95 ms | Cost per case |",
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    `| baseline | ${percent(summary.precision)} | ${percent(summary.recall)} | ${percent(summary.crossFileRecall)} | ${summary.cleanFindings} | ${number(summary.tokensPerCase)} | ${number(summary.p50Ms)} | ${number(summary.p95Ms)} | ${cost} |`,
    "",
    `Found ${summary.matched}, missed ${summary.missed}, and reported ${summary.unexpected} unexpected findings. ${percent(summary.cleanFalsePositiveRate)} of clean cases had a finding. Forbidden-path findings: ${summary.forbiddenPathFindings}.`,
    `Of ${summary.submitted} schema-valid candidates, ${percent(summary.locationValidity)} had valid locations and ${percent(summary.evidenceTraceability)} quoted traceable evidence. Validation rejected ${summary.rejected} candidates. The duplicate rate was ${percent(summary.duplicateRate)}.`,
    "A dash means the metric could not be calculated.",
    "",
    "| Group | Label | Expected | Predicted | Precision | Recall |",
    "| --- | --- | ---: | ---: | ---: | ---: |",
    ...Object.entries({ Category: summary.byCategory, Severity: summary.bySeverity }).flatMap(
      ([group, buckets]) =>
        Object.entries(buckets).map(
          ([label, metrics]) =>
            `| ${group} | ${label} | ${metrics.expected} | ${metrics.predicted} | ${percent(metrics.precision)} | ${percent(metrics.recall)} |`,
        ),
    ),
    "",
    "## Cases",
    "",
    "| Case | Matched | Missed | Unexpected | Submitted | Rejected | Coverage |",
    "| --- | ---: | ---: | ---: | ---: | ---: | --- |",
    ...report.cases.map(
      (result) =>
        `| ${result.id} | ${result.matches.length} | ${result.missed.length} | ${result.unexpected.length} | ${result.validation.submitted} | ${result.validation.rejected} | ${result.coverageComplete ? "Complete" : "Incomplete"} |`,
    ),
    "",
    "## Misses, unexpected findings, and failed files",
    "",
    ...report.cases.flatMap((result) => [
      ...result.missed.map(
        ({ path, startLine, reason }) =>
          `- ${result.id} missed ${plain(path)}:${startLine}. ${plain(reason)}`,
      ),
      ...result.unexpected.map(
        ({ path, line, title }) =>
          `- ${result.id} reported an unexpected finding at ${plain(path)}:${line}. ${plain(title)}`,
      ),
      ...result.files.flatMap((file) =>
        file.status === "failed" || (file.status === "skipped" && file.incomplete)
          ? [`- ${result.id} could not review ${plain(file.path)} (${file.reason}).`]
          : [],
      ),
    ]),
    "",
  ].join("\n");

  await Promise.all([
    writeFile(join(directory, "report.json"), JSON.stringify(report, null, 2) + "\n", {
      flag: "wx",
    }),
    writeFile(join(directory, "report.md"), markdown, { flag: "wx" }),
  ]);
}
