# Benchmark history store

This folder is written by `scripts/ingest.mjs` from the **Benchmarks** workflow
(`.github/workflows/benchmarks.yml`) and committed to `master` by `github-actions[bot]` with `[skip ci]`.
It is published together with `site/` to GitHub Pages: <https://antomys.github.io/CuriousBenchmarks/>.
Do not edit by hand. `runs/*.json` are the source of truth; every other file (and the comparison fields inside
the run files) is derived and can be regenerated with `node scripts/ingest.mjs --rebuild`.

| File | Content |
|---|---|
| `runs/<id>.json` | One workflow run attempt. `id` = `<UTC trigger time>_<sha7>_r<run id>a<attempt>` (local/sample runs without a run id: `<UTC time>_<sha7>`). `groups[]` = one leg (suite × os × tfm) with BenchmarkDotNet `job`, runtime, CPU, arch, `status` (`ok`/`partial`/`failed`) and `rows` as arrays in the column order given by `fields`. `failures[]` lists failed, partial and missing legs (`stage`: `build`, `benchmark`, `no-results`, `some-cases`, `verify`, `missing-artifact`). `plannedLegs` = size of the planned matrix. |
| `index.json` | All runs, newest first (by trigger time, run id, attempt): metadata, `job`, `smoke`, `superseded`, `sample`, suites/OS/TFMs and verdict counts. `latest` = newest run that is neither a smoke test nor superseded (the dashboard headline). |
| `latest.json` | Snapshot: the newest *comparable* group with at least one measurement for every (suite, os, tfm) leg — smoke-test (dry) and superseded runs are skipped, and a suite-filtered manual run does not hide other suites. |
| `trends/<suite>.json` | History per benchmark: `series[type|method|params][os|tfm] = [[runIndex, mean, error, alloc], …]` (a non-`short` job gets its own key `os|tfm|job`), `runs[]` = run metadata (oldest first). Smoke-test and superseded runs are excluded. A suite whose legs all failed has an empty `series`. |

## Row fields

`type, method, params` identify the case (BenchmarkDotNet type, method and parameter string; `params` may contain `|`,
so split a `type|method|params` key only at the first two separators).
`mean, error, stddev, median` are **nanoseconds** per operation (5/4 significant digits; `error` = half of the
99.9 % confidence interval, `null` when BenchmarkDotNet could not compute it, e.g. for the `dry` job).
`alloc` = managed bytes allocated per operation (`null` without MemoryDiagnoser), `gen0/gen1/gen2` = GC
collections per 1,000 operations (`null` when not reported). `prev` = index into the run's `prevRuns` (the run the
case was compared with), `prevMean`, `prevAlloc` = that run's values, `thr` = noise band in %, `v` / `va` = time /
allocation verdict: `R` regression, `I` improvement, `U` unchanged (within noise), `N` new (no earlier result),
`X` unavailable (this run has no measurement for the case; `prevMean` still shows the earlier value).

## Identity, ordering and re-runs

* A run is keyed by **(GitHub run id, run attempt)**. Its timestamp is the workflow run's trigger time
  (`created_at`, identical for every attempt), so a run never changes id when it is re-ingested.
* Ingesting the same (run id, attempt) again replaces that run's file in place (same id). A new attempt of the same
  run is stored as its own run; earlier attempts are marked `superseded` and are no longer used as a baseline,
  in `latest.json` or in trends (they stay listed so links keep working).
* Runs are ordered by (trigger time, run id, attempt). Every ingestion, `--rebuild` and `--prune` recomputes all
  derived data from `runs/*.json` in that order, so a re-run of an older workflow run is slotted into history and
  every later run is re-compared against it.

## Comparison rule

Each case is compared with the most recent earlier run that has the same (suite, os, tfm, **BenchmarkDotNet job**,
type, method, params) and a measurement — short only with short, medium only with medium.
Time: flagged only when |Δ%| > max(5 %, 2 × the larger relative error of both runs).
Allocations: flagged when |Δ| ≥ 16 B and |Δ%| > 5 % (or when a zero-allocation case starts allocating).

**Smoke tests:** legs of the `dry` job (a single iteration) are stored and listed (`smoke: true` when the whole run
is dry), compared only with earlier dry legs, and never used for `latest.json`, trends, the headline run or as a
baseline for short/medium legs.

**Missing legs:** the workflow passes the planned matrix (`--plan`) to the ingest step; every planned leg without an
uploaded artifact is recorded as a failed leg with stage `missing-artifact`, so `counts.legs` equals the planned
number of legs (12 suites × 3 OS × 2 TFMs = 72 for a full run).

## Size, retention and compaction

* Raw BenchmarkDotNet output is **not** committed; it stays in workflow artifacts (`bdn-*`) for **3 days**, the
  repository's artifact-retention cap.
* A full run is a few hundred KB of compact JSON. Current policy: **keep everything** — at weekly + per-push cadence
  this stays far below GitHub's repository size recommendations for years. Revisit if `docs/data` grows beyond
  ~100 MB (e.g. keep only weekly runs older than a year).
* To compact history, remove runs by id and recompute everything (comparisons of the remaining runs, index, latest,
  trends) in one step, then validate:

  ```sh
  node scripts/ingest.mjs --prune 20260101T031700Z_abc1234_r123456a1 20260108T031700Z_def5678_r123999a1
  node scripts/check-site.mjs
  ```

  Run ids are listed in `index.json` (`runs[].id`). `--prune` refuses unknown or malformed ids.
* Runs flagged `"sample": true` were generated locally to seed the dashboard; the first real CI ingestion removes them
  (`--rebuild --drop-samples` does the same by hand).
