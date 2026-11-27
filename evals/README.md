# Review evaluation

Run the diff-only reviewer against 16 saved pull request cases.

```bash
pnpm eval --mode baseline
```

The command uses the review model settings from the root `.env`. It sends eligible fixture diffs to that model and writes `report.json` and `report.md` in a new `evals/results/run-*` directory. It exits with code 1 after writing the reports if any case has incomplete coverage. Use `--out <new-directory>` to choose a report directory.

The set includes planted defects, five cases with evidence in an unchanged file, three clean changes, one case with insufficient evidence, and one real PR. Synthetic revision IDs are SHA-256 hashes of the before and after file maps. The real case uses the original Git commit IDs and full saved diff from [p-limit PR #98](https://github.com/sindresorhus/p-limit/pull/98). Its label follows the [later fix for unhandled rejections](https://github.com/sindresorhus/p-limit/commit/9df0d27f82ab3cb6d7e1087f5bda94ce911d33ca). The MIT license for those patches is in [LICENSE.p-limit](LICENSE.p-limit).

## Read the results

- **Precision** is the share of valid findings that matched a known defect. **Recall** is the share of known defects the reviewer found. A match uses the same file and category with at most three lines between the ranges. One finding can match one label. Matching by location and category can give credit for a plausible guess about a cross-file change, so cross-file recall alone does not establish that the reviewer saw the missing context.
- **Submitted** counts findings in valid structured submissions. **Rejected** counts individual findings removed by deterministic path, line, evidence, category, or duplicate checks. Reports use only validated findings for scoring. A file can have complete coverage even if every candidate was rejected. Provider errors, unusable submissions, and budget skips leave coverage incomplete, and their expected findings still count as misses.
- Each report records the requested model, model IDs returned by the provider, prompt version, case-set version and hash, scoring version, limits, and temperature. Timing and findings can vary on repeated runs.

The initial live run is available as [Markdown](results/p3-baseline/report.md) and [JSON](results/p3-baseline/report.json). To repeat it with the same cost estimate, pass the rates from the Mesh API model catalog used for that run. The estimate uses standard token rates and excludes cache discounts.

```bash
pnpm eval --mode baseline --input-usd-per-million 0.15 --output-usd-per-million 0.60
```
