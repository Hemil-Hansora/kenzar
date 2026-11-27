import { mkdir, mkdtemp, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { reviewEnv } from "@repo/env/review";
import { z } from "zod";
import { BASELINE_PROMPT_VERSION } from "../review/baseline";
import { configuredBaseline } from "../review/configured-baseline";
import { loadCases } from "./cases";
import { writeReport } from "./report";
import { runBaseline, summarize } from "./run";
import { LINE_TOLERANCE, SCORING_VERSION } from "./score";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const rate = z.string().trim().min(1).transform(Number).pipe(z.number().nonnegative());

async function main() {
  const { values } = parseArgs({
    options: {
      mode: { type: "string" },
      out: { type: "string" },
      "input-usd-per-million": { type: "string" },
      "output-usd-per-million": { type: "string" },
    },
  });
  if (values.mode !== "baseline") {
    throw new Error("Usage: pnpm eval --mode baseline [--out <new-directory>]");
  }

  const baseline = configuredBaseline(0);
  if (!baseline) throw new Error("Set OPENAI_API_KEY and REVIEW_MODEL to run the baseline.");
  const inputRate = values["input-usd-per-million"];
  const outputRate = values["output-usd-per-million"];
  let rates;
  if (inputRate !== undefined || outputRate !== undefined) {
    const parsed = z.object({ inputPerMillion: rate, outputPerMillion: rate }).safeParse({
      inputPerMillion: inputRate,
      outputPerMillion: outputRate,
    });
    if (!parsed.success)
      throw new Error("Supply both USD-per-million rates as non-negative numbers.");
    rates = parsed.data;
  }

  const dataset = loadCases(await readFile(resolve(root, "evals/cases.json"), "utf8"));
  const results = resolve(root, "evals/results");
  const output = values.out ? resolve(root, values.out) : undefined;
  if (output) {
    await mkdir(output);
  } else {
    await mkdir(results, { recursive: true });
  }
  const directory = output ?? (await mkdtemp(resolve(results, "run-")));
  const startedAt = new Date().toISOString();
  const cases = await runBaseline(dataset.cases, baseline.model, baseline.tokenBudget, rates);
  const summary = summarize(cases);
  await writeReport(directory, {
    mode: "baseline",
    publication: "dry-run",
    startedAt,
    model: baseline.model.model,
    gateway: new URL(reviewEnv.OPENAI_BASE_URL ?? "https://api.openai.com").host,
    options: baseline.options,
    tokenBudget: baseline.tokenBudget,
    promptVersion: BASELINE_PROMPT_VERSION,
    caseSetVersion: dataset.version,
    caseSetSha256: dataset.digest,
    scoringVersion: SCORING_VERSION,
    lineTolerance: LINE_TOLERANCE,
    ratesUsdPerMillion: rates ?? null,
    summary,
    cases,
  });
  console.log(
    `Wrote reports to ${directory} (${summary.completeCases}/${summary.cases} cases with complete coverage).`,
  );
  if (summary.completeCases !== summary.cases) process.exitCode = 1;
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Evaluation failed.");
  process.exitCode = 1;
});
