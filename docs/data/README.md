# Benchmark history store

This folder is written by `scripts/ingest.mjs` from the **Benchmarks** workflow
(`.github/workflows/benchmarks.yml`) and committed to `master` by `github-actions[bot]` with `[skip ci]`.
It is published together with `site/` to GitHub Pages: <https://antomys.github.io/CuriousBenchmarks/>.
Do not edit by hand; regenerate derived files with `node scripts/ingest.mjs --rebuild`.

| File | Content |
|---|---|
| `index.json` | All runs, newest first: id, UTC timestamp, commit, workflow run link, BenchmarkDotNet job, `sample` flag, suites/OS/TFMs and verdict counts. `latest` = newest run id. |
| `runs/<UTC-timestamp>_<sha7>.json` | One normalized run. `groups[]` = one leg (suite × os × tfm) with runtime, CPU, arch and `rows` as arrays in the column order given by `fields`. `failures[]` lists failed/partial legs. |
| `latest.json` | Snapshot: the newest group for every (suite, os, tfm) leg across all runs (a suite-filtered manual run does not hide other suites). |
| `trends/<suite>.json` | History per benchmark: `series[type|method|params][os|tfm] = [[runIndex, mean, error, alloc], …]`, `runs[]` = run metadata (oldest first). |

## Row fields

`type, method, params` identify the case (BenchmarkDotNet type, method and parameter string).
`mean, error, stddev, median` are **nanoseconds** per operation (5/4 significant digits; `error` = half of the
99.9 % confidence interval, `null` when BenchmarkDotNet could not compute it, e.g. for the `dry` job).
`alloc` = managed bytes allocated per operation (`null` without MemoryDiagnoser), `gen0/gen1/gen2` = GC
collections per 1,000 operations. `prev` = index into the run's `prevRuns` (the run the case was compared with),
`prevMean`, `prevAlloc` = that run's values, `thr` = noise band in %, `v` / `va` = time / allocation verdict:
`R` regression, `I` improvement, `U` unchanged (within noise), `N` new.

## Comparison rule

Each case is compared with the most recent earlier run that has the same (suite, type, method, params, os, tfm).
Time: flagged only when |Δ%| > max(5 %, 2 × the larger relative error of both runs).
Allocations: flagged when |Δ| ≥ 16 B and |Δ%| > 5 % (or when a zero-allocation case starts allocating).

## Size and retention policy

* Raw BenchmarkDotNet output is **not** committed; it stays in workflow artifacts (`bdn-*`, 30-day retention).
* A full run (12 suites × 3 OS × 2 TFMs) is a few hundred KB of compact JSON; derived files are rebuilt from
  `runs/` on every ingestion, so deleting old run files and running `node scripts/ingest.mjs --rebuild` is a
  safe way to compact history. Current policy: **keep everything** — at weekly + per-push cadence this stays far
  below GitHub's repository size recommendations for years. Revisit if `docs/data` grows beyond ~100 MB
  (e.g. keep only weekly runs older than a year).
* Runs flagged `"sample": true` were generated locally to seed the dashboard; the first real CI ingestion removes them.
* Re-running the aggregation of the same workflow run replaces that run instead of duplicating it.
