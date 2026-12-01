# Benchmark history store

This folder is written by `scripts/ingest.mjs` from the **Benchmarks** workflow
(`.github/workflows/benchmarks.yml`) and committed to `master` by `github-actions[bot]` with `[skip ci]`.
It is published together with `site/` to GitHub Pages: <https://antomys.github.io/CuriousBenchmarks/>.
Do not edit by hand. `sources/*.json` are the source of truth: **append-only, immutable** records of what each workflow run
attempt measured. Every other file — including `runs/*.json`, which carry the same data plus the comparisons — is derived
and regenerated from `sources/` by every ingestion, `--rebuild` and `--prune`. The published site does not include `sources/`.

| File | Content |
|---|---|
| `sources/<id>.json` | Immutable source record of one workflow run attempt: run metadata, `failures[]` and `groups[]` exactly as in `runs/<id>.json`, but rows only have the measurement columns (`type … gen2`) and there is no `prevRuns` / `superseded`. Written once by ingestion and never rewritten. |
| `runs/<id>.json` | *(derived)* One workflow run attempt. `id` = `<UTC trigger time>_<sha7>_r<run id>a<attempt>` (local/sample runs without a run id: `<UTC time>_<sha7>`). `groups[]` = one leg (suite × os × tfm) with BenchmarkDotNet `job`, runtime, CPU, arch, `status` (`ok`/`partial`/`failed`) and `rows` as arrays in the column order given by `fields`. `failures[]` lists failed, partial and missing legs (`stage`: `build`, `benchmark`, `no-results`, `some-cases`, `verify`, `missing-artifact`, `invalid-manifest`). `plannedLegs` = size of the planned matrix. |
| `index.json` | All runs, newest first (by trigger time, run id, attempt): metadata, `job`, `smoke`, `superseded`, `sample`, suites/OS/TFMs and verdict counts. `latest` = newest run that is neither a smoke test nor superseded (the dashboard headline). |
| `latest.json` | Snapshot: the newest *comparable* group with at least one measurement for every (suite, os, tfm) leg — smoke-test (dry) and superseded runs are skipped, and a suite-filtered manual run does not hide other suites. |
| `catalog.json` | *(not stored here)* Generated into the published site's `data/` by `scripts/build-site.mjs` (via `scripts/benchmark-catalog.mjs`) from `src/main`: code snippet, called service method and source location of every `[Benchmark]` method, keyed suite → class → method, merged with the curated names in `scripts/benchmark-names.json` (readable title, the type being compared, the job it does, a one-line note, class and suite titles, parameter labels). The Compare page groups rows by that type and job. The dashboard uses it for the benchmark cards and degrades to readable labels without it. A data directory must not contain its own `catalog.json`. |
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
* Source records are append-only. Ingesting the same (run id, attempt) again is a no-op when the record would be
  byte-for-byte identical (e.g. the `commit` job re-ingesting on a newer branch tip) and a **hard error** when it would differ —
  measurements are never replaced. To correct a stored record, remove it explicitly with `--prune <id>` and ingest again.
* A new attempt of the same run is stored as its own run; earlier attempts are marked `superseded` and are no longer used as a baseline,
  in `latest.json` or in trends (they stay listed so links keep working).
* Runs are ordered by (trigger time, run id, attempt). Every ingestion, `--rebuild` and `--prune` recomputes all
  derived data from `sources/*.json` in that order, so a re-run of an older workflow run is slotted into history and
  every later run is re-compared against it.

## Leg identity

The ingest step trusts only the planned matrix and the artifact directory names (`bdn-<os>-<tfm>-<suite>`, strict charset;
suite names like `Benchmarks.Enum`). Artifacts outside the plan or with an unparsable name are rejected and not stored. A leg
whose `manifest.json` is missing, malformed or disagrees with that identity (suite, OS, TFM, job, step outcomes) is stored as a
failed leg with stage `invalid-manifest` and its reports are ignored; the other legs are ingested normally. Every output path
is verified to stay inside the data directory.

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
* To compact history, remove runs by id (source record and derived file) and recompute everything (comparisons of the remaining runs, index, latest,
  trends) in one step, then validate:

  ```sh
  node scripts/ingest.mjs --prune 20260101T031700Z_abc1234_r123456a1 20260108T031700Z_def5678_r123999a1
  node scripts/check-site.mjs
  ```

  Run ids are listed in `index.json` (`runs[].id`). `--prune` refuses unknown or malformed ids.
* Runs flagged `"sample": true` were generated locally to seed the dashboard; the first real CI ingestion removes them
  (`--rebuild --drop-samples` does the same by hand). This and `--prune` are the only ways a source record is removed.
* Data written before source records existed (only `runs/*.json`) is converted once with `node scripts/ingest.mjs --migrate-legacy`;
  until then ingestion refuses to run rather than dropping a run file that has no source record.
