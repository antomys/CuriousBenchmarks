#!/usr/bin/env node
// Converts BenchmarkDotNet "full compressed" JSON reports (*-report-full-compressed.json)
// produced by the CI benchmark legs into the compact history store under docs/data/.
//
//   docs/data/sources/<id>.json   one workflow run attempt as measured (SOURCE OF TRUTH, append-only, immutable)
//   docs/data/runs/<id>.json      the same run plus its comparisons (prev pointers, verdicts, supersession) (derived)
//   docs/data/index.json          list of runs (newest first) with metadata and counts                     (derived)
//   docs/data/latest.json         newest comparable result for every (suite, os, tfm) leg                  (derived)
//   docs/data/trends/<suite>.json per-benchmark history across all runs (for line charts)                (derived)
//
// Source records are append-only: ingestion only ever ADDS a new sources/<id>.json. Replaying the same
// (run id, attempt) with byte-identical content is a no-op; replaying it with different content is a hard
// error (the stored record is never replaced). The only ways to remove a source record are explicit:
// --prune <id> (compaction) and the automatic removal of locally generated "sample" records. Everything
// else (runs/, index.json, latest.json, trends/) is regenerated from sources/ on every ingestion,
// --rebuild and --prune, so comparisons and supersession can change without touching any source record.
//
// Identity and order
//   A run is keyed by (GitHub run id, run attempt): id = <trigger-time>_<sha7>_r<runId>a<attempt>.
//   The timestamp is the workflow run's trigger time (passed with --timestamp), so re-running an old
//   workflow run keeps its place in history. Runs are ordered by (timestamp, run id, attempt), so a
//   late-arriving older run is inserted in chronological order and later runs are re-compared.
//
// Leg identity (trust boundary)
//   <dir> must contain one directory per leg named like its artifact: bdn-<os>-<tfm>-<suite>. The leg's
//   identity comes from that name (validated against a strict charset) and, when --plan is given, it must
//   be a planned leg; out-of-plan or unparsable directories are rejected (not stored). The leg's
//   manifest.json is only cross-checked against that identity: a missing, malformed or mismatching
//   manifest makes the leg a failed leg (stage "invalid-manifest") whose reports are ignored; it never
//   aborts the ingestion of the other legs. Every output path is checked to stay inside --data.
//
// Leg status (from the manifest's CI step outcomes status.build / status.bench / status.verify, all three
// required, each one of success / failure / cancelled / skipped)
//   ok       all three outcomes are "success", every case was measured and every report parsed.
//   partial  build succeeded, the benchmark step ran ("success" or "failure"), at least one case was measured,
//            but something else is wrong (benchmark step failure, verification not "success", unmeasured cases,
//            unreadable reports).
//   failed   no valid measurement, or the build did not succeed, or the benchmark step was "cancelled" or
//            "skipped". Measurements of a failed leg are stored (they are what was uploaded) but never serve
//            as a baseline and never feed latest.json or trends.
//
// Comparison rule
//   Every case is compared with the most recent EARLIER run that has the same
//   (suite, os, tfm, BenchmarkDotNet job, type, method, params) and a valid measurement, skipping
//   superseded attempts and other attempts of the same workflow run. A change is flagged only when
//   |delta %| > max(5 %, 2 x relative error) - see thresholdPct() below.
//   "dry" legs are smoke tests: they are stored and listed, compared only with earlier dry legs,
//   and never used for latest.json, trends or as a baseline of short/medium legs.
//
// Usage:
//   node scripts/ingest.mjs --input <dir> [--data docs/data] [--plan plan.json] [--sample] [--note text]
//        [--sha <sha>] [--timestamp <iso>] [--job short] [--run-id N] [--run-attempt N] [--keep-samples]
//   node scripts/ingest.mjs --rebuild [--data docs/data] [--drop-samples]
//   node scripts/ingest.mjs --prune <run-id> [<run-id> ...] [--data docs/data]
//   node scripts/ingest.mjs --migrate-legacy [--data docs/data]   (runs/*.json without a source -> sources/)
//
// --plan is the planned matrix ({suites, tfms, oses, job}); planned legs without an artifact are
// recorded as failed "missing artifact" legs.
// Dependency-free: Node.js >= 18 built-ins only.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const SCHEMA = 2;
export const FIELDS = ['type', 'method', 'params', 'mean', 'error', 'stddev', 'median', 'alloc',
  'gen0', 'gen1', 'gen2', 'prev', 'prevMean', 'prevAlloc', 'thr', 'v', 'va'];
// Verdict codes: R = regression (slower / more allocations), I = improvement,
// U = unchanged (within the noise band), N = new (no earlier result to compare with),
// X = unavailable (this run produced no measurement for the case).
export const VERDICTS = ['R', 'I', 'U', 'N', 'X'];
export const MIN_THRESHOLD_PCT = 5;
export const ALLOC_MIN_DELTA_BYTES = 16;
export const SMOKE_JOBS = ['dry'];
export const SOURCE_SCHEMA = 1;
/** Columns of a source record row: measurements only, no comparison fields. */
export const SOURCE_FIELDS = ['type', 'method', 'params', 'mean', 'error', 'stddev', 'median', 'alloc', 'gen0', 'gen1', 'gen2'];
const DERIVED_ROW_FIELDS = FIELDS.filter(f => !SOURCE_FIELDS.includes(f));
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/;
// Leg identity charsets. They are deliberately strict because the suite name becomes a file name
// (trends/<suite>.json) and the values are shown on the dashboard.
export const SUITE_RE = /^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z0-9_]+)*$/;
export const OS_RE = /^[a-z][a-z0-9]{0,19}$/;
export const TFM_RE = /^net\d{1,2}\.\d{1,2}$/;
const JOB_RE = /^[A-Za-z][A-Za-z0-9_-]{0,39}$/;
const LEG_DIR_RE = /^bdn-([a-z][a-z0-9]{0,19})-(net\d{1,2}\.\d{1,2})-(.+)$/;
const STEP_OUTCOMES = ['success', 'failure', 'cancelled', 'skipped'];
const REPO_RE = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;
const SERVER_RE = /^https:\/\/[A-Za-z0-9.-]{1,253}(?::\d{1,5})?$/;

// ---------------------------------------------------------------- helpers

export function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const key = a.slice(2);
    if (key === 'prune') {
      const ids = [];
      while (i + 1 < argv.length && !argv[i + 1].startsWith('--')) ids.push(argv[++i]);
      out.prune = ids;
      continue;
    }
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) out[key] = true;
    else { out[key] = next; i++; }
  }
  return out;
}

function walk(dir, predicate, acc = []) {
  if (!fs.existsSync(dir)) return acc;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, predicate, acc);
    else if (e.isFile() && predicate(e.name)) acc.push(p); // symbolic links are never followed
  }
  return acc;
}

export function readJsonLenient(file) {
  let text = fs.readFileSync(file, 'utf8');
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  try { return JSON.parse(text); } catch { /* fall through */ }
  // Older BenchmarkDotNet versions could emit bare NaN / Infinity tokens.
  text = text.replace(/([:\[,]\s*)(-?Infinity|NaN)(?=\s*[,\]}])/g, '$1null');
  return JSON.parse(text);
}

const num = x => (typeof x === 'number' && Number.isFinite(x) ? x : null);
const intOrNull = x => { const n = Number(x); return x !== null && x !== undefined && x !== '' && Number.isInteger(n) && n >= 0 ? n : null; };

/** Round to n significant digits (keeps files small; BDN itself prints ~4). */
export function sig(x, n = 5) {
  const v = num(x);
  if (v === null) return null;
  if (v === 0) return 0;
  return Number(v.toPrecision(n));
}

export const validSuite = s => typeof s === 'string' && s.length <= 100 && SUITE_RE.test(s);
export const validLegIdentity = g => !!g && validSuite(g.suite) && typeof g.os === 'string' && OS_RE.test(g.os) && typeof g.tfm === 'string' && TFM_RE.test(g.tfm);
const validId = id => typeof id === 'string' && ID_RE.test(id) && !id.includes('..');

/** Joins below base and throws unless the resolved path stays strictly inside base. */
export function safeJoin(base, ...segments) {
  const b = path.resolve(base);
  const p = path.resolve(b, ...segments);
  const rel = path.relative(b, p);
  if (!rel || rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) throw new Error('refusing path outside ' + b + ': ' + p);
  return p;
}

function assertIdentity(g, where) {
  if (!validLegIdentity(g)) throw new Error(where + ': invalid leg identity ' + JSON.stringify([g && g.suite, g && g.os, g && g.tfm]));
}

/** JSON with recursively sorted object keys: the comparison basis for source-record replays. */
export function canonicalJson(v) {
  if (Array.isArray(v)) return '[' + v.map(canonicalJson).join(',') + ']';
  if (v && typeof v === 'object') return '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + canonicalJson(v[k])).join(',') + '}';
  return JSON.stringify(v === undefined ? null : v);
}

/**
 * Writes data with data[key] = now, unless the file already holds the same content apart from that timestamp:
 * then the stored timestamp is kept, so an unchanged rebuild or an identical replay rewrites nothing.
 */
export function writeJsonStamped(file, data, key, now, pretty = false) {
  const plain = JSON.parse(JSON.stringify({ ...data, [key]: null }));
  let stamp = now;
  try {
    const old = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (old && typeof old[key] === 'string' && old[key] && canonicalJson({ ...old, [key]: null }) === canonicalJson(plain)) stamp = old[key];
  } catch { /* missing or unreadable: write a fresh file */ }
  data[key] = stamp;
  writeJson(file, data, pretty);
  return stamp;
}

function writeJson(file, data, pretty = false) {
  const text = (pretty ? JSON.stringify(data, null, 1) : JSON.stringify(data)) + '\n';
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') === text) return false;
  fs.writeFileSync(file, text);
  return true;
}

export const legKey = g => g.suite + '|' + g.os + '|' + g.tfm;
export const caseKey = r => r.type + '|' + r.method + '|' + r.params;
export const isSmokeJob = job => SMOKE_JOBS.includes(String(job || '').toLowerCase());

export function rowToArray(r) { return FIELDS.map(f => (r[f] === undefined ? null : r[f])); }
export function rowFromArray(a, fields = FIELDS) {
  const o = {};
  fields.forEach((f, i) => { o[f] = a[i]; });
  return o;
}

/** Chronological order: trigger timestamp, then GitHub run id, then attempt, then id. */
export function runOrder(a, b) {
  return String(a.timestamp).localeCompare(String(b.timestamp)) ||
    (intOrNull(a.runId) ?? -1) - (intOrNull(b.runId) ?? -1) ||
    (intOrNull(a.runAttempt) ?? 0) - (intOrNull(b.runAttempt) ?? 0) ||
    String(a.id).localeCompare(String(b.id));
}

// ---------------------------------------------------------------- comparison

/** Noise band in percent: max(5 %, 2 x the larger relative 99.9 % CI half-width). */
export function thresholdPct(cur, prev) {
  const rel = (m, e) => (num(m) && num(e) !== null && m > 0 ? e / m : 0);
  return Math.max(MIN_THRESHOLD_PCT, 200 * Math.max(rel(cur.mean, cur.error), rel(prev.mean, prev.error)));
}

export function timeVerdict(cur, prev) {
  if (num(cur.mean) === null) return { v: 'X', thr: null };
  if (!prev || num(prev.mean) === null || prev.mean <= 0) return { v: 'N', thr: null };
  const thr = thresholdPct(cur, prev);
  const pct = (cur.mean - prev.mean) / prev.mean * 100;
  return { v: pct > thr ? 'R' : pct < -thr ? 'I' : 'U', thr: Math.round(thr * 10) / 10 };
}

export function allocVerdict(cur, prev) {
  if (num(cur.alloc) === null) return 'X';
  if (!prev || num(prev.alloc) === null) return 'N';
  const d = cur.alloc - prev.alloc;
  if (Math.abs(d) < ALLOC_MIN_DELTA_BYTES) return 'U';
  if (prev.alloc === 0) return d > 0 ? 'R' : 'U';
  const pct = d / prev.alloc * 100;
  return pct > MIN_THRESHOLD_PCT ? 'R' : pct < -MIN_THRESHOLD_PCT ? 'I' : 'U';
}

// ---------------------------------------------------------------- parsing

function metric(b, id) {
  const m = (b.Metrics || []).find(x => x && x.Descriptor && x.Descriptor.Id === id);
  return m ? num(m.Value) : undefined;
}

export function parseReport(json) {
  const host = json.HostEnvironmentInfo || {};
  const rows = [];
  for (const b of json.Benchmarks || []) {
    const s = b.Statistics || null;
    const mem = b.Memory || null;
    const ops = mem && num(mem.TotalOperations);
    const hasMetrics = Array.isArray(b.Metrics) && b.Metrics.length > 0;
    let alloc = metric(b, 'Allocated Memory');
    if (alloc === undefined) alloc = !hasMetrics && mem && ops ? num(mem.BytesAllocatedPerOperation) : null;
    const gen = (id, field) => {
      const v = metric(b, id);
      if (v !== undefined) return v;
      if (hasMetrics || !mem || !ops) return null;
      const raw = num(mem[field]);
      return raw === null ? null : raw / ops * 1000; // a missing GC field is "unknown", not 0
    };
    const job = /:\s*([^(]+)/.exec(b.DisplayInfo || '');
    rows.push({
      type: String(b.Type || '?'),
      method: String(b.Method || b.MethodTitle || '?'),
      params: String(b.Parameters || ''),
      job: job ? job[1].trim() : '',
      mean: s ? sig(s.Mean) : null,
      error: s && s.ConfidenceInterval ? sig(s.ConfidenceInterval.Margin, 4) : null,
      stddev: s ? sig(s.StandardDeviation, 4) : null,
      median: s ? sig(s.Median) : null,
      alloc: alloc === null || alloc === undefined ? null : Math.round(alloc),
      gen0: sig(gen('Gen0Collects', 'Gen0Collections'), 4),
      gen1: sig(gen('Gen1Collects', 'Gen1Collections'), 4),
      gen2: sig(gen('Gen2Collects', 'Gen2Collections'), 4),
    });
  }
  return {
    rows,
    host: {
      runtime: host.RuntimeVersion || null,
      cpu: host.ProcessorName || null,
      osVersion: host.OsVersion || null,
      arch: host.Architecture ? String(host.Architecture).toLowerCase() : null,
      bdn: host.BenchmarkDotNetVersion || null,
    },
  };
}

/** Parses an artifact directory name bdn-<os>-<tfm>-<suite>; null when it is not a valid leg identity. */
export function parseLegDir(name) {
  const m = LEG_DIR_RE.exec(String(name));
  if (!m) return null;
  const id = { suite: m[3], os: m[1], tfm: m[2] };
  return validLegIdentity(id) ? id : null;
}

const clean = (v, n = 200) => (typeof v === 'string' && v.trim() ? v.slice(0, n) : null);

/** Returns why a manifest does not match the trusted leg identity (null when it does). */
export function manifestProblem(m, id, expectedJob) {
  if (!m || typeof m !== 'object' || Array.isArray(m)) return 'manifest.json is not a JSON object';
  for (const k of ['suite', 'os', 'tfm']) {
    if (m[k] !== id[k]) return 'manifest ' + k + ' ' + JSON.stringify(m[k]) + ' does not match the artifact (' + id[k] + ')';
  }
  if (expectedJob) { if (m.job !== expectedJob) return 'manifest job ' + JSON.stringify(m.job) + ' does not match the planned job (' + expectedJob + ')'; }
  else if (typeof m.job !== 'string' || !JOB_RE.test(m.job)) return 'manifest job ' + JSON.stringify(m.job) + ' is invalid';
  const st = m.status;
  if (!st || typeof st !== 'object' || Array.isArray(st)) return 'manifest status is missing';
  for (const k of ['build', 'bench', 'verify']) {
    if (st[k] === null || st[k] === undefined || st[k] === '') return 'manifest status.' + k + ' is missing (all CI outcomes build, bench and verify are required)';
    if (!STEP_OUTCOMES.includes(st[k])) return 'manifest status.' + k + ' ' + JSON.stringify(st[k]) + ' is invalid';
  }
  return null;
}

function emptyGroup(id, job) {
  return { suite: id.suite, os: id.os, tfm: id.tfm, job: job || null, arch: null, runtime: null, cpu: null, osVersion: null, bdn: null, runner: null, status: 'ok', rows: [] };
}

/** Reads one leg directory whose identity was already derived from its (trusted) name. */
export function readLeg(dir, id, expectedJob = null) {
  const g = emptyGroup(id, expectedJob);
  const mf = path.join(dir, 'manifest.json');
  let m = null, problem = null;
  try {
    if (!fs.lstatSync(mf).isFile()) problem = 'manifest.json is not a regular file';
    else m = readJsonLenient(mf);
  } catch (e) {
    problem = e && e.code === 'ENOENT' ? 'manifest.json is missing' : 'manifest.json could not be parsed (' + String(e && e.message || e).slice(0, 200) + ')';
  }
  problem ||= manifestProblem(m, id, expectedJob);
  if (problem) {
    g.status = 'failed';
    g.failure = { stage: 'invalid-manifest', message: 'Leg artifact rejected, its reports were ignored: ' + problem };
    return { group: g, manifest: null };
  }
  g.job = expectedJob || m.job;
  g.arch = clean(m.arch, 40); g.runtime = clean(m.runtime, 80); g.cpu = clean(m.cpu); g.runner = clean(m.runner, 80);
  const reports = walk(dir, n => n.endsWith('-report-full-compressed.json')).sort();
  const errors = [];
  for (const rf of reports) {
    try {
      const rep = parseReport(readJsonLenient(rf));
      g.rows.push(...rep.rows);
      g.runtime = clean(rep.host.runtime, 80) || g.runtime;
      g.cpu = clean(rep.host.cpu) || g.cpu;
      g.osVersion = clean(rep.host.osVersion) || g.osVersion;
      g.arch = clean(rep.host.arch, 40) || g.arch;
      g.bdn = clean(rep.host.bdn, 40) || g.bdn;
    } catch (e) {
      errors.push(path.basename(rf) + ': ' + e.message);
    }
  }
  // Same (type, method, params) more than once => several BDN jobs; disambiguate by job name.
  const seen = new Map();
  for (const r of g.rows) seen.set(caseKey(r), (seen.get(caseKey(r)) || 0) + 1);
  for (const r of g.rows) if (seen.get(caseKey(r)) > 1 && r.job) r.params = (r.params ? r.params + ', ' : '') + 'Job=' + r.job;
  for (const r of g.rows) delete r.job;

  const st = m.status; // all three outcomes present and valid (manifestProblem)
  const failedRows = g.rows.filter(r => r.mean === null).length;
  const validRows = g.rows.length - failedRows;
  // The measurements cannot be trusted unless the build succeeded and the benchmark step actually ran to an end.
  const untrusted = st.build !== 'success' || st.bench === 'cancelled' || st.bench === 'skipped';
  const allSuccess = st.build === 'success' && st.bench === 'success' && st.verify === 'success';
  if (validRows === 0 || untrusted) g.status = 'failed';
  else if (!allSuccess || failedRows > 0 || errors.length) g.status = 'partial';
  else g.status = 'ok';
  let stage = null;
  if (st.build !== 'success') stage = 'build';
  else if (st.bench !== 'success') stage = 'benchmark';
  else if (g.rows.length === 0) stage = 'no-results';
  else if (failedRows) stage = 'some-cases';
  else if (st.verify !== 'success') stage = 'verify';
  else if (errors.length) stage = 'invalid-report';
  g.failure = g.status === 'ok' ? null : {
    stage,
    message: [
      stage === 'build' ? 'Build ' + st.build : null,
      stage === 'benchmark' ? 'Benchmark run ' + st.bench : null,
      stage === 'no-results' ? 'No BenchmarkDotNet JSON report was produced' : null,
      stage === 'verify' ? 'Result verification ' + st.verify : null,
      failedRows ? failedRows + ' case(s) produced no measurement' : null,
      untrusted && validRows ? validRows + ' measured case(s) were stored but are not used as a baseline, for the latest results or trends' : null,
      ...errors,
    ].filter(Boolean).join('; ') || 'Leg failed',
  };
  return { group: g, manifest: m };
}

/**
 * Reads every leg directory (bdn-<os>-<tfm>-<suite>) directly below inputDir.
 * opts.planned: planned legs (from plannedLegs()); when given, other legs are rejected.
 * opts.job: the planned BenchmarkDotNet job; manifests must agree with it.
 * Returns { legs: [{group, manifest}], rejected: [{name, reason}] }.
 */
export function readLegs(inputDir, opts = {}) {
  const legs = [], rejected = [];
  if (!fs.existsSync(inputDir)) return { legs, rejected };
  const planned = opts.planned ? new Set(opts.planned.map(legKey)) : null;
  const seen = new Set();
  const entries = fs.readdirSync(inputDir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const e of entries) {
    if (!e.isDirectory()) { if (e.name.startsWith('bdn-') || e.name === 'manifest.json') rejected.push({ name: e.name, reason: 'not a leg artifact directory' }); continue; }
    const id = parseLegDir(e.name);
    if (!id) { rejected.push({ name: e.name, reason: 'not a valid leg artifact name (expected bdn-<os>-<tfm>-<suite>)' }); continue; }
    if (planned && !planned.has(legKey(id))) { rejected.push({ name: e.name, reason: 'leg is not in the planned matrix' }); continue; }
    const k = legKey(id).toLowerCase();
    if (seen.has(k)) { rejected.push({ name: e.name, reason: 'duplicate leg identity' }); continue; }
    seen.add(k);
    legs.push(readLeg(path.join(inputDir, e.name), id, opts.job || null));
  }
  return { legs, rejected };
}

/** Normalizes a plan ({suites, tfms, oses|os}) into the list of planned (suite, os, tfm) legs. */
export function plannedLegs(plan) {
  if (!plan) return null;
  const suites = Array.isArray(plan.suites) ? plan.suites : [];
  const tfms = Array.isArray(plan.tfms) ? plan.tfms : [];
  const oses = Array.isArray(plan.oses) ? plan.oses : Array.isArray(plan.os) ? plan.os : [];
  const out = [];
  for (const suite of suites) for (const os of oses) for (const tfm of tfms) {
    const p = { suite: String(suite), os: String(os).replace(/-latest$/, ''), tfm: String(tfm) };
    assertIdentity(p, 'plan');
    out.push(p);
  }
  return out;
}

/** Adds a failed "missing artifact" group for every planned leg that has no uploaded artifact. */
export function addMissingLegs(groups, planned, job) {
  if (!planned) return 0;
  const have = new Set(groups.map(legKey));
  let missing = 0;
  for (const p of planned) {
    if (have.has(legKey(p))) continue;
    have.add(legKey(p));
    missing++;
    groups.push({
      ...emptyGroup(p, job), status: 'failed',
      failure: { stage: 'missing-artifact', message: 'No artifact was uploaded for this planned leg (job cancelled, timed out, runner lost or upload failed)' },
    });
  }
  return missing;
}

// ---------------------------------------------------------------- store

function runsDir(dataDir) { return path.join(dataDir, 'runs'); }
function sourcesDir(dataDir) { return path.join(dataDir, 'sources'); }
const sourceFile = (dataDir, id) => { if (!validId(id)) throw new Error('invalid run id: ' + id); return safeJoin(dataDir, 'sources', id + '.json'); };
const runFileOf = (dataDir, id) => { if (!validId(id)) throw new Error('invalid run id: ' + id); return safeJoin(dataDir, 'runs', id + '.json'); };

/** Loads a run or source file and expands its compact rows into objects. */
export function loadRunFile(file) {
  const run = readJsonLenient(file);
  const fields = run.fields || FIELDS;
  for (const g of run.groups || []) g.rows = (g.rows || []).map(a => (Array.isArray(a) ? rowFromArray(a, fields) : a));
  run.groups ||= [];
  run.failures ||= [];
  return run;
}

const listJson = dir => (fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => f.endsWith('.json')).sort() : []);

/** Every source record in sources/ (the source of truth), validated and chronologically ordered (oldest first). */
export function loadAllRuns(dataDir) {
  const runs = [];
  for (const f of listJson(sourcesDir(dataDir))) {
    const run = loadRunFile(path.join(sourcesDir(dataDir), f));
    if (run.id + '.json' !== f || !validId(run.id)) throw new Error('sources/' + f + ': file name does not match a valid run id (' + run.id + ')');
    for (const g of run.groups) assertIdentity(g, 'sources/' + f);
    for (const x of run.failures) assertIdentity(x, 'sources/' + f + ' (failures)');
    runs.push(run);
  }
  return runs.sort(runOrder);
}

/** The immutable source record of a run: what was measured, without anything derived from other runs. */
export function sourceRecord(run) {
  return {
    schema: SOURCE_SCHEMA, id: run.id, timestamp: run.timestamp, sha: run.sha, sha7: run.sha7, ref: run.ref ?? null,
    event: run.event ?? null, runId: run.runId ?? null, runAttempt: run.runAttempt ?? null, runUrl: run.runUrl ?? null,
    commitUrl: run.commitUrl ?? null, repository: run.repository ?? null, job: run.job ?? null, smoke: !!run.smoke,
    sample: !!run.sample, note: run.note ?? null, bdn: run.bdn ?? null, plannedLegs: run.plannedLegs ?? null,
    failures: (run.failures || []).map(f => ({ ...f })),
    fields: SOURCE_FIELDS,
    groups: run.groups.map(g => ({ ...g, rows: g.rows.map(r => SOURCE_FIELDS.map(f => (r[f] === undefined ? null : r[f]))) })),
  };
}

/** The derived run file: source record + comparisons (prevRuns, superseded, per-row prev/verdicts). */
function serializeRun(run) {
  const src = sourceRecord(run);
  return {
    ...src, schema: SCHEMA, superseded: run.superseded || null, prevRuns: run.prevRuns || [],
    fields: FIELDS,
    groups: run.groups.map(g => ({ ...g, rows: g.rows.map(rowToArray) })),
  };
}

/** Recovers the source record from a derived run file (drops comparison fields). */
export function sourceOfDerived(derived) {
  const run = { ...derived, groups: (derived.groups || []).map(g => ({ ...g, rows: (g.rows || []).map(r => {
    const o = Array.isArray(r) ? rowFromArray(r, derived.fields || FIELDS) : { ...r };
    for (const f of DERIVED_ROW_FIELDS) delete o[f];
    return o;
  }) })) };
  return sourceRecord(run);
}

function counts(run) {
  const groups = run.groups;
  const c = { cases: 0, regressions: 0, improvements: 0, unchanged: 0, new: 0, unavailable: 0, allocRegressions: 0, allocImprovements: 0,
    legs: groups.length, plannedLegs: run.plannedLegs ?? null, failedLegs: 0, partialLegs: 0, missingLegs: 0, smokeLegs: 0 };
  const missing = new Set((run.failures || []).filter(f => f.stage === 'missing-artifact').map(legKey));
  for (const g of groups) {
    if (g.status === 'failed') c.failedLegs++;
    if (g.status === 'partial') c.partialLegs++;
    if (missing.has(legKey(g))) c.missingLegs++;
    if (isSmokeJob(g.job ?? run.job)) c.smokeLegs++;
    for (const r of g.rows) {
      c.cases++;
      if (r.v === 'R') c.regressions++; else if (r.v === 'I') c.improvements++;
      else if (r.v === 'U') c.unchanged++; else if (r.v === 'X') c.unavailable++; else c.new++;
      if (r.va === 'R') c.allocRegressions++; else if (r.va === 'I') c.allocImprovements++;
    }
  }
  return c;
}

/** Only measurements of a leg that did not fail may serve as baselines, latest results or trends. */
export const baselineGroup = g => g.status !== 'failed';

/**
 * Recomputes every derived comparison in chronological order (oldest first): marks superseded
 * attempts, fills prevRuns and row prev/prevMean/prevAlloc/thr/v/va. Mutates the runs.
 */
export function compareAll(runs) {
  const latestAttempt = new Map();
  for (const r of runs) if (r.runId !== null && r.runId !== undefined) {
    const k = String(r.runId);
    if (!latestAttempt.has(k) || runOrder(latestAttempt.get(k), r) < 0) latestAttempt.set(k, r);
  }
  for (const r of runs) {
    const top = r.runId !== null && r.runId !== undefined ? latestAttempt.get(String(r.runId)) : null;
    r.superseded = top && top !== r ? top.id : null;
  }
  // baselines: "suite|os|tfm|job" -> Map(caseKey -> { run, mean, alloc, error })
  const base = new Map();
  for (const run of runs) {
    run.prevRuns = [];
    for (const g of run.groups) {
      const bk = legKey(g) + '|' + String(g.job ?? run.job ?? '').toLowerCase();
      const m = base.get(bk);
      for (const r of g.rows) {
        const p = m && m.get(caseKey(r));
        if (p) {
          let idx = run.prevRuns.indexOf(p.run);
          if (idx < 0) { run.prevRuns.push(p.run); idx = run.prevRuns.length - 1; }
          r.prev = idx; r.prevMean = p.mean; r.prevAlloc = p.alloc;
        } else { r.prev = null; r.prevMean = null; r.prevAlloc = null; }
        const prev = p ? { mean: p.mean, alloc: p.alloc, error: p.error } : null;
        const t = timeVerdict(r, prev);
        r.v = t.v; r.thr = t.thr; r.va = allocVerdict(r, prev);
      }
    }
    if (run.superseded) continue; // superseded attempts never serve as a baseline
    for (const g of run.groups) {
      if (!baselineGroup(g)) continue; // failed legs (e.g. cancelled benchmark step) never serve as a baseline
      const bk = legKey(g) + '|' + String(g.job ?? run.job ?? '').toLowerCase();
      let m = base.get(bk);
      if (!m) { m = new Map(); base.set(bk, m); }
      for (const r of g.rows) if (num(r.mean) !== null) m.set(caseKey(r), { run: run.id, mean: r.mean, alloc: r.alloc, error: r.error });
    }
  }
  return runs;
}

function indexEntry(run) {
  return {
    id: run.id, file: 'runs/' + run.id + '.json', timestamp: run.timestamp, sha: run.sha, sha7: run.sha7, ref: run.ref ?? null,
    event: run.event ?? null, runId: run.runId ?? null, runAttempt: run.runAttempt ?? null, runUrl: run.runUrl ?? null,
    commitUrl: run.commitUrl ?? null, job: run.job ?? null, smoke: !!run.smoke, superseded: run.superseded || null,
    sample: !!run.sample, note: run.note ?? null,
    suites: [...new Set(run.groups.map(g => g.suite))].sort(),
    os: [...new Set(run.groups.map(g => g.os))].sort(),
    tfms: [...new Set(run.groups.map(g => g.tfm))].sort(),
    counts: counts(run),
  };
}

/** A run/group may feed latest.json, trends and the overview only if it is a real, current measurement. */
const comparableRun = run => !run.superseded;
const comparableGroup = (run, g) => comparableRun(run) && !isSmokeJob(g.job ?? run.job) && baselineGroup(g);

/**
 * Rebuilds everything derived from runs/*.json: comparisons inside the run files, index.json,
 * latest.json and trends/*.json. Returns the index.
 */
export function rebuildAll(dataDir, opts = {}) {
  const runs = compareAll(loadAllRuns(dataDir));
  // runs/ is derived: a run file without a source record is never silently dropped (it could be legacy data).
  const ids = new Set(runs.map(r => r.id));
  const orphans = listJson(runsDir(dataDir)).filter(f => !ids.has(f.replace(/\.json$/, '')));
  if (orphans.length) throw new Error('runs/ contains file(s) without a source record in sources/: ' + orphans.join(', ') + ' (legacy data: run "ingest.mjs --migrate-legacy"; to delete a run use --prune)');
  for (const run of runs) writeJson(runFileOf(dataDir, run.id), serializeRun(run));

  const latestByLeg = new Map();
  const trends = new Map();
  const suites = new Set();
  for (const run of runs) {
    for (const g of run.groups) {
      assertIdentity(g, run.id);
      suites.add(g.suite);
      let t = trends.get(g.suite);
      if (!t) { t = { runIdx: new Map(), runs: [], series: {} }; trends.set(g.suite, t); }
      if (!comparableGroup(run, g)) continue;
      const job = g.job ?? run.job ?? null;
      if (g.rows.some(r => num(r.mean) !== null)) {
        latestByLeg.set(legKey(g), { ...g, job, run: run.id, timestamp: run.timestamp, sha: run.sha, sha7: run.sha7, sample: !!run.sample });
      }
      for (const r of g.rows) {
        if (num(r.mean) === null) continue;
        if (!t.runIdx.has(run.id)) {
          t.runIdx.set(run.id, t.runs.length);
          t.runs.push({ id: run.id, timestamp: run.timestamp, sha7: run.sha7, job: run.job ?? null, sample: !!run.sample });
        }
        const ck = caseKey(r);
        // Different BenchmarkDotNet jobs (short / medium) are separate series, never one line.
        const lk = g.os + '|' + g.tfm + (job && String(job).toLowerCase() !== 'short' ? '|' + job : '');
        const s = (t.series[ck] ||= {});
        (s[lk] ||= []).push([t.runIdx.get(run.id), r.mean, r.error, r.alloc]);
      }
    }
  }
  const trendDir = path.join(dataDir, 'trends');
  const keep = new Set([...trends.keys()].map(s => s + '.json'));
  if (fs.existsSync(trendDir)) for (const f of fs.readdirSync(trendDir)) if (f.endsWith('.json') && !keep.has(f)) fs.unlinkSync(path.join(trendDir, f));
  for (const [suite, t] of trends) {
    writeJson(safeJoin(trendDir, suite + '.json'), { schema: SCHEMA, suite, fields: ['run', 'mean', 'error', 'alloc'], runs: t.runs, series: t.series });
  }
  const now = opts.now || new Date().toISOString();
  const groups = [...latestByLeg.values()].sort((a, b) => legKey(a).localeCompare(legKey(b)));
  writeJsonStamped(safeJoin(dataDir, 'latest.json'), {
    schema: SCHEMA,
    generated: now,
    description: 'Newest comparable (non-smoke, non-superseded) result for every (suite, os, tfm) leg across all runs.',
    fields: FIELDS,
    groups: groups.map(g => ({ ...g, rows: g.rows.map(rowToArray) })),
  }, 'generated', now);
  const entries = runs.map(indexEntry).reverse(); // newest first
  const headline = entries.find(e => !e.smoke && !e.superseded) || entries[0] || null;
  const index = { schema: SCHEMA, updated: now, latest: headline ? headline.id : null, suites: [...suites].sort(), runs: entries };
  writeJsonStamped(safeJoin(dataDir, 'index.json'), index, 'updated', now, true); // sets index.updated
  return index;
}

export function loadIndex(dataDir) {
  const f = path.join(dataDir, 'index.json');
  if (!fs.existsSync(f)) return { schema: SCHEMA, updated: null, latest: null, suites: [], runs: [] };
  return readJsonLenient(f);
}

/** Deletes a run's source record and its derived run file (explicit removal only). */
function removeRun(dataDir, id) {
  fs.rmSync(sourceFile(dataDir, id), { force: true });
  fs.rmSync(runFileOf(dataDir, id), { force: true });
}

/** Removes the given run ids (source records and derived files) and rebuilds every derived file. */
export function prune(dataDir, ids, opts = {}) {
  const removed = [];
  for (const id of ids) {
    if (!validId(id)) throw new Error('invalid run id: ' + id);
    if (!fs.existsSync(sourceFile(dataDir, id))) throw new Error('unknown run id: ' + id);
  }
  for (const id of ids) { removeRun(dataDir, id); removed.push(id); }
  return { removed, index: rebuildAll(dataDir, opts) };
}

/** Removes locally generated sample runs (the only automatic removal of source records). */
export function dropSamples(dataDir, log = () => {}) {
  for (const run of loadAllRuns(dataDir).filter(r => r.sample)) { log('dropping sample run ' + run.id); removeRun(dataDir, run.id); }
}

/** One-time migration: creates sources/<id>.json for every legacy runs/<id>.json that has none. */
export function migrateLegacy(dataDir, opts = {}) {
  const migrated = [];
  for (const f of listJson(runsDir(dataDir))) {
    const id = f.replace(/\.json$/, '');
    if (fs.existsSync(sourceFile(dataDir, id))) continue;
    const derived = readJsonLenient(path.join(runsDir(dataDir), f));
    if (derived.id !== id) throw new Error('runs/' + f + ': id mismatch');
    const src = sourceOfDerived(derived);
    for (const g of src.groups) assertIdentity(g, 'runs/' + f);
    fs.mkdirSync(sourcesDir(dataDir), { recursive: true });
    fs.writeFileSync(sourceFile(dataDir, id), JSON.stringify(src) + '\n', { flag: 'wx' });
    migrated.push(id);
  }
  return { migrated, index: rebuildAll(dataDir, opts) };
}

// ---------------------------------------------------------------- summary

function fmtNs(ns) {
  if (ns === null || ns === undefined) return 'n/a';
  const units = [[1e9, 's'], [1e6, 'ms'], [1e3, 'us'], [1, 'ns']];
  for (const [d, u] of units) if (Math.abs(ns) >= d || d === 1) return (ns / d).toFixed(ns / d >= 100 ? 1 : 2) + ' ' + u;
  return String(ns);
}

const mdCell = v => String(v).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');

function summaryMarkdown(run, c, siteUrl, rejected = []) {
  const lines = [];
  const tags = [run.sample ? 'sample' : null, run.smoke ? 'smoke test' : null, run.superseded ? 'superseded by ' + run.superseded : null].filter(Boolean);
  lines.push('### Benchmark results ' + (tags.length ? '(' + tags.join(', ') + ') ' : '') + '- ' + run.id, '');
  lines.push('| Cases | Slower | Faster | Within noise | New | Unavailable | Failed legs | Missing legs |', '|---:|---:|---:|---:|---:|---:|---:|---:|');
  lines.push('| ' + [c.cases, c.regressions, c.improvements, c.unchanged, c.new, c.unavailable, c.failedLegs + ' / ' + (c.plannedLegs ?? c.legs), c.missingLegs].join(' | ') + ' |', '');
  const all = [];
  for (const g of run.groups) if (baselineGroup(g)) for (const r of g.rows) if (r.v === 'R' || r.v === 'I') all.push({ g, r, pct: (r.mean - r.prevMean) / r.prevMean * 100 });
  all.sort((a, b) => Math.abs(b.pct) - Math.abs(a.pct));
  if (all.length) {
    lines.push('Largest changes (beyond the noise band):', '', '| Suite | Benchmark | OS | TFM | Previous | Current | Delta |', '|---|---|---|---|---:|---:|---:|');
    for (const { g, r, pct } of all.slice(0, 15)) {
      lines.push('| ' + [g.suite, r.type + '.' + r.method + (r.params ? ' (' + r.params + ')' : ''), g.os, g.tfm, fmtNs(r.prevMean), fmtNs(r.mean), (pct > 0 ? '+' : '') + pct.toFixed(1) + '% ' + (r.v === 'R' ? 'slower' : 'faster')].map(mdCell).join(' | ') + ' |');
    }
    lines.push('');
  }
  const failed = run.failures || [];
  if (failed.length) {
    lines.push('Failed or partial legs:', '');
    for (const f of failed) lines.push('- ' + f.suite + ' / ' + f.os + ' / ' + f.tfm + ': ' + (f.message || f.stage));
    lines.push('');
  }
  if (rejected.length) {
    lines.push('Rejected artifacts (not stored):', '');
    for (const r of rejected) lines.push('- ' + mdCell(r.name).slice(0, 200) + ': ' + r.reason);
    lines.push('');
  }
  if (siteUrl) lines.push('Dashboard: ' + siteUrl, '');
  return lines.join('\n');
}

// ---------------------------------------------------------------- main

function compactTimestamp(iso) {
  return iso.replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
}

export function ingest(opts) {
  const dataDir = path.resolve(opts.data || 'docs/data');
  const e = opts.env || process.env;
  const sample = !!opts.sample;
  fs.mkdirSync(sourcesDir(dataDir), { recursive: true });

  const plan = opts.plan ? readJsonLenient(path.resolve(opts.plan)) : null;
  const planned = plannedLegs(plan);
  const job = opts.job || (plan && plan.job) || null;
  if (job !== null && !JOB_RE.test(String(job))) throw new Error('invalid job: ' + job);
  const { legs, rejected } = readLegs(path.resolve(opts.input), { planned, job });
  for (const r of rejected) console.error('::warning::Rejected leg artifact "' + r.name.slice(0, 200) + '": ' + r.reason);
  if (legs.length === 0 && !plan) throw new Error('No valid leg directory (bdn-<os>-<tfm>-<suite>) found below ' + opts.input);
  const first = (legs.find(l => l.manifest) || {}).manifest || {};
  const sha = String(opts.sha || first.sha || e.GITHUB_SHA || '0000000');
  if (!/^[0-9a-f]{7,40}$/i.test(sha)) throw new Error('invalid sha: ' + sha);
  const tsInput = opts.timestamp || first.timestamp || Date.now();
  const tsDate = new Date(tsInput);
  if (Number.isNaN(tsDate.getTime())) throw new Error('invalid timestamp: ' + tsInput);
  let timestamp = tsDate.toISOString();
  const runId = intOrNull(opts['run-id'] ?? e.GITHUB_RUN_ID ?? first.runId);
  const runAttempt = runId === null ? null : (intOrNull(opts['run-attempt'] ?? e.GITHUB_RUN_ATTEMPT ?? first.runAttempt) ?? 1);
  const serverIn = e.GITHUB_SERVER_URL || first.serverUrl || 'https://github.com';
  const server = SERVER_RE.test(serverIn) ? serverIn : 'https://github.com';
  const repoIn = e.GITHUB_REPOSITORY || first.repository || null;
  const repo = repoIn && REPO_RE.test(repoIn) ? repoIn : null;
  const groupJob = job || null;

  // Identity: (run id, attempt) when known, otherwise (timestamp, sha). All attempts of a workflow run
  // share its trigger time; a run id already stored keeps its trigger time.
  const stored = loadAllRuns(dataDir);
  const sibling = runId !== null ? stored.find(r => intOrNull(r.runId) === runId) : null;
  if (sibling && sibling.timestamp !== timestamp) {
    console.log('run ' + runId + ' is already stored with trigger time ' + sibling.timestamp + '; keeping it (was ' + timestamp + ')');
    timestamp = sibling.timestamp;
  }
  const same = runId !== null
    ? stored.find(r => intOrNull(r.runId) === runId && intOrNull(r.runAttempt) === runAttempt)
    : stored.find(r => r.timestamp === timestamp && r.sha === sha && (r.runId === null || r.runId === undefined));
  const id = same ? same.id : compactTimestamp(timestamp) + '_' + sha.slice(0, 7) + (runId !== null ? '_r' + runId + 'a' + runAttempt : '');
  if (!validId(id)) throw new Error('invalid run id: ' + id);

  const groups = legs.map(l => l.group);
  for (const g of groups) g.job ||= groupJob;
  addMissingLegs(groups, planned, groupJob);
  for (const g of groups) assertIdentity(g, 'leg');
  groups.sort((a, b) => legKey(a).localeCompare(legKey(b)));
  const failures = groups.filter(g => g.failure).map(g => ({ suite: g.suite, os: g.os, tfm: g.tfm, status: g.status, ...g.failure }));
  for (const g of groups) delete g.failure;
  const run = {
    id, timestamp, sha, sha7: sha.slice(0, 7),
    ref: clean(opts.ref || first.ref || e.GITHUB_REF || null),
    event: clean(opts.event || e.GITHUB_EVENT_NAME || null, 40),
    runId, runAttempt,
    runUrl: runId !== null && repo ? server + '/' + repo + '/actions/runs/' + runId + (runAttempt > 1 ? '/attempts/' + runAttempt : '') : null,
    commitUrl: repo ? server + '/' + repo + '/commit/' + sha : null,
    repository: repo,
    job: groupJob,
    smoke: groups.length > 0 && groups.every(g => isSmokeJob(g.job)),
    sample, note: opts.note ? String(opts.note).slice(0, 1000) : null,
    bdn: groups.map(g => g.bdn).find(Boolean) || null,
    plannedLegs: planned ? planned.length : null,
    failures, groups,
  };
  const record = sourceRecord(run);
  const file = sourceFile(dataDir, id);
  let replay = false;
  if (same) {
    // Append-only: an identical replay is a no-op, a differing one is refused.
    if (canonicalJson(readJsonLenient(file)) !== canonicalJson(JSON.parse(JSON.stringify(record)))) {
      throw new Error('run ' + (runId !== null ? runId + ' attempt ' + runAttempt : id) + ' is already stored as sources/' + id + '.json with DIFFERENT content. ' +
        'Source records are immutable; ingestion never replaces measurements. If the stored record is wrong, remove it explicitly with ' +
        '"node scripts/ingest.mjs --prune ' + id + '" and ingest again.');
    }
    replay = true;
    console.log('run ' + id + ' is already stored with identical content; nothing to add');
  }
  if (!sample && !opts['keep-samples']) dropSamples(dataDir, m => console.log(m));
  if (!replay) fs.writeFileSync(file, JSON.stringify(record) + '\n', { flag: 'wx' });
  const index = rebuildAll(dataDir, opts);
  const entry = index.runs.find(r => r.id === id);
  const final = loadRunFile(runFileOf(dataDir, id));

  const md = summaryMarkdown(final, entry.counts, opts['site-url'], rejected);
  if (opts.summary) fs.writeFileSync(opts.summary, md);
  if (e.GITHUB_STEP_SUMMARY && !opts.quiet) fs.appendFileSync(e.GITHUB_STEP_SUMMARY, md + '\n');
  if (!opts.quiet) console.log(md);
  return { id, file: entry.file, counts: entry.counts, replay, rejected };
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const dataDir = path.resolve(opts.data || 'docs/data');
  if (opts.prune) {
    if (!opts.prune.length) { console.error('usage: ingest.mjs --prune <run-id> [<run-id> ...]'); process.exit(2); }
    const res = prune(dataDir, opts.prune);
    console.log('Removed ' + res.removed.length + ' run(s); rebuilt derived data for ' + res.index.runs.length + ' run(s).');
    return;
  }
  if (opts['migrate-legacy']) {
    const res = migrateLegacy(dataDir);
    console.log('Migrated ' + res.migrated.length + ' legacy run file(s) to sources/; rebuilt derived data for ' + res.index.runs.length + ' run(s).');
    return;
  }
  if (opts.rebuild) {
    if (opts['drop-samples']) dropSamples(dataDir, m => console.log(m));
    const index = rebuildAll(dataDir);
    console.log('Rebuilt derived files for ' + index.runs.length + ' run(s).');
    return;
  }
  if (!opts.input) { console.error('usage: ingest.mjs --input <dir> [--data docs/data] [--plan plan.json] [--sample] | --rebuild | --prune <id...> | --migrate-legacy'); process.exit(2); }
  const res = ingest(opts);
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, 'run-id=' + res.id + '\nrun-file=' + res.file + '\n');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(); } catch (err) { console.error('::error::' + (err && err.stack || err)); process.exit(1); }
}
