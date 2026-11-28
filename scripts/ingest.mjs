#!/usr/bin/env node
// Converts BenchmarkDotNet "full compressed" JSON reports (*-report-full-compressed.json)
// produced by the CI benchmark legs into the compact history store under docs/data/.
//
//   docs/data/index.json          list of runs (newest first) with metadata and counts
//   docs/data/runs/<id>.json      one normalized run: <UTC-timestamp>_<sha7>.json
//   docs/data/latest.json         newest result for every (suite, os, tfm) leg (snapshot)
//   docs/data/trends/<suite>.json per-benchmark history across all runs (for line charts)
//
// Every case is compared with the most recent earlier run that contains the same
// (suite, type, method, params, os, tfm) key. A change is flagged only when
// |delta %| > max(5 %, 2 x relative error) - see thresholdPct() below.
//
// Usage:
//   node scripts/ingest.mjs --input <dir> [--data docs/data] [--sample] [--note text]
//        [--sha <sha>] [--timestamp <iso>] [--job short] [--keep-samples]
//   node scripts/ingest.mjs --rebuild [--data docs/data]   # regenerate latest/trends/index
//
// <dir> is searched recursively for manifest.json files (written by scripts/env-manifest.mjs);
// every directory holding a manifest is one leg, and its *-report-full-compressed.json files
// (anywhere below it) are that leg's results. Dependency-free: Node.js >= 18 built-ins only.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const SCHEMA = 1;
export const FIELDS = ['type', 'method', 'params', 'mean', 'error', 'stddev', 'median', 'alloc',
  'gen0', 'gen1', 'gen2', 'prev', 'prevMean', 'prevAlloc', 'thr', 'v', 'va'];
// Verdict codes: R = regression (slower / more allocations), I = improvement,
// U = unchanged (within the noise band), N = new (no earlier result to compare with).
export const MIN_THRESHOLD_PCT = 5;
export const ALLOC_MIN_DELTA_BYTES = 16;

// ---------------------------------------------------------------- helpers

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) out[a.slice(2)] = true;
    else { out[a.slice(2)] = next; i++; }
  }
  return out;
}

function walk(dir, predicate, acc = []) {
  if (!fs.existsSync(dir)) return acc;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, predicate, acc);
    else if (predicate(e.name)) acc.push(p);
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

/** Round to n significant digits (keeps files small; BDN itself prints ~4). */
export function sig(x, n = 5) {
  const v = num(x);
  if (v === null) return null;
  if (v === 0) return 0;
  return Number(v.toPrecision(n));
}

function writeJson(file, data, pretty = false) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, (pretty ? JSON.stringify(data, null, 1) : JSON.stringify(data)) + '\n');
}

export const legKey = g => g.suite + '|' + g.os + '|' + g.tfm;
export const caseKey = r => r.type + '|' + r.method + '|' + r.params;

export function rowToArray(r) { return FIELDS.map(f => (r[f] === undefined ? null : r[f])); }
export function rowFromArray(a, fields = FIELDS) {
  const o = {};
  fields.forEach((f, i) => { o[f] = a[i]; });
  return o;
}

// ---------------------------------------------------------------- comparison

/** Noise band in percent: max(5 %, 2 x the larger relative 99.9 % CI half-width). */
export function thresholdPct(cur, prev) {
  const rel = (m, e) => (num(m) && num(e) !== null && m > 0 ? e / m : 0);
  return Math.max(MIN_THRESHOLD_PCT, 200 * Math.max(rel(cur.mean, cur.error), rel(prev.mean, prev.error)));
}

export function timeVerdict(cur, prev) {
  if (!prev || num(prev.mean) === null || prev.mean <= 0 || num(cur.mean) === null) return { v: 'N', thr: null };
  const thr = thresholdPct(cur, prev);
  const pct = (cur.mean - prev.mean) / prev.mean * 100;
  return { v: pct > thr ? 'R' : pct < -thr ? 'I' : 'U', thr: Math.round(thr * 10) / 10 };
}

export function allocVerdict(cur, prev) {
  if (!prev || num(prev.alloc) === null || num(cur.alloc) === null) return 'N';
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
      return !hasMetrics && mem && ops ? num(mem[field]) / ops * 1000 : null;
    };
    const job = /:\s*([^(]+)/.exec(b.DisplayInfo || '');
    rows.push({
      type: b.Type || '?',
      method: b.Method || b.MethodTitle || '?',
      params: b.Parameters || '',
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

/** Reads every leg (directory with manifest.json) below inputDir. */
export function readLegs(inputDir) {
  const manifests = walk(inputDir, n => n === 'manifest.json');
  const legs = [];
  for (const mf of manifests) {
    const m = readJsonLenient(mf);
    const dir = path.dirname(mf);
    const reports = walk(dir, n => n.endsWith('-report-full-compressed.json')).sort();
    const g = {
      suite: m.suite, os: m.os, tfm: m.tfm, arch: m.arch || null,
      runtime: m.runtime || null, cpu: m.cpu || null, osVersion: null, bdn: null,
      runner: m.runner || null, status: 'ok', rows: [],
    };
    const errors = [];
    for (const rf of reports) {
      try {
        const rep = parseReport(readJsonLenient(rf));
        g.rows.push(...rep.rows);
        g.runtime = rep.host.runtime || g.runtime;
        g.cpu = rep.host.cpu || g.cpu;
        g.osVersion = rep.host.osVersion || g.osVersion;
        g.arch = rep.host.arch || g.arch;
        g.bdn = rep.host.bdn || g.bdn;
      } catch (e) {
        errors.push(path.basename(rf) + ': ' + e.message);
      }
    }
    // Same (type, method, params) more than once => several BDN jobs; disambiguate by job name.
    const seen = new Map();
    for (const r of g.rows) seen.set(caseKey(r), (seen.get(caseKey(r)) || 0) + 1);
    for (const r of g.rows) if (seen.get(caseKey(r)) > 1 && r.job) r.params = (r.params ? r.params + ', ' : '') + 'Job=' + r.job;
    for (const r of g.rows) delete r.job;

    const st = m.status || {};
    const failedRows = g.rows.filter(r => r.mean === null).length;
    if (g.rows.length === 0) g.status = 'failed';
    else if (st.bench === 'failure' || failedRows > 0 || errors.length) g.status = 'partial';
    let stage = null;
    if (st.build && st.build !== 'success') stage = 'build';
    else if (st.bench && st.bench !== 'success') stage = 'benchmark';
    else if (g.rows.length === 0) stage = 'no-results';
    else if (failedRows) stage = 'some-cases';
    g.failure = g.status === 'ok' ? null : {
      stage,
      message: [
        stage === 'build' ? 'Build ' + st.build : null,
        stage === 'benchmark' ? 'Benchmark run ' + st.bench : null,
        stage === 'no-results' ? 'No BenchmarkDotNet JSON report was produced' : null,
        failedRows ? failedRows + ' case(s) produced no measurement' : null,
        ...errors,
      ].filter(Boolean).join('; '),
    };
    legs.push({ group: g, manifest: m });
  }
  return legs;
}

// ---------------------------------------------------------------- store

export function loadIndex(dataDir) {
  const f = path.join(dataDir, 'index.json');
  if (!fs.existsSync(f)) return { schema: SCHEMA, updated: null, latest: null, suites: [], runs: [] };
  return readJsonLenient(f);
}

export function loadRun(dataDir, entry) {
  const run = readJsonLenient(path.join(dataDir, entry.file));
  const fields = run.fields || FIELDS;
  for (const g of run.groups) g.rows = g.rows.map(a => (Array.isArray(a) ? rowFromArray(a, fields) : a));
  return run;
}

function removeRun(dataDir, index, entry) {
  const f = path.join(dataDir, entry.file);
  if (fs.existsSync(f)) fs.unlinkSync(f);
  index.runs = index.runs.filter(r => r.id !== entry.id);
}

function compactTimestamp(iso) {
  return iso.replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
}

function counts(groups) {
  const c = { cases: 0, regressions: 0, improvements: 0, unchanged: 0, new: 0, allocRegressions: 0, allocImprovements: 0, legs: groups.length, failedLegs: 0, partialLegs: 0 };
  for (const g of groups) {
    if (g.status === 'failed') c.failedLegs++;
    if (g.status === 'partial') c.partialLegs++;
    for (const r of g.rows) {
      c.cases++;
      if (r.v === 'R') c.regressions++; else if (r.v === 'I') c.improvements++;
      else if (r.v === 'U') c.unchanged++; else c.new++;
      if (r.va === 'R') c.allocRegressions++; else if (r.va === 'I') c.allocImprovements++;
    }
  }
  return c;
}

/** Fills prev/prevMean/prevAlloc/thr/v/va on every row; returns the list of referenced run ids. */
export function compareWithHistory(groups, priorEntries, loader) {
  const pending = new Map();
  for (const g of groups) {
    const m = new Map();
    for (const r of g.rows) m.set(caseKey(r), r);
    pending.set(legKey(g), m);
  }
  const prevRuns = [];
  let left = groups.reduce((n, g) => n + g.rows.length, 0);
  for (const entry of priorEntries) {
    if (left === 0) break;
    let run;
    try { run = loader(entry); } catch (e) { console.warn('warn: cannot read ' + entry.file + ': ' + e.message); continue; }
    for (const pg of run.groups) {
      const m = pending.get(legKey(pg));
      if (!m || m.size === 0) continue;
      for (const pr of pg.rows) {
        const cur = m.get(caseKey(pr));
        if (!cur || num(pr.mean) === null) continue;
        let idx = prevRuns.indexOf(run.id);
        if (idx < 0) { prevRuns.push(run.id); idx = prevRuns.length - 1; }
        cur.prev = idx; cur.prevMean = pr.mean; cur.prevAlloc = pr.alloc; cur._prevError = pr.error;
        m.delete(caseKey(pr));
        left--;
      }
    }
  }
  for (const g of groups) {
    for (const r of g.rows) {
      // The noise band uses the larger of both runs' error bars (see thresholdPct).
      const prev = r.prev === undefined || r.prev === null ? null : { mean: r.prevMean, alloc: r.prevAlloc, error: r._prevError ?? null };
      delete r._prevError;
      const t = timeVerdict(r, prev);
      r.v = t.v; r.thr = t.thr; r.va = allocVerdict(r, prev);
      if (!prev) { r.prev = null; r.prevMean = null; r.prevAlloc = null; }
    }
  }
  return prevRuns;
}

function cachingLoader(dataDir) {
  const cache = new Map();
  return entry => {
    if (cache.has(entry.id)) return cache.get(entry.id);
    const run = loadRun(dataDir, entry);
    cache.set(entry.id, run);
    return run;
  };
}

function serializeRun(run) {
  return { ...run, fields: FIELDS, groups: run.groups.map(g => ({ ...g, rows: g.rows.map(rowToArray) })) };
}

/** Rebuilds latest.json, trends/*.json and index.suites from the run files. */
export function rebuildDerived(dataDir, index) {
  const loader = cachingLoader(dataDir);
  const ordered = [...index.runs].sort((a, b) => a.timestamp.localeCompare(b.timestamp)); // oldest first
  const latestByLeg = new Map();
  const trends = new Map();
  const suites = new Set();
  ordered.forEach((entry, runIdx) => {
    const run = loader(entry);
    for (const g of run.groups) {
      suites.add(g.suite);
      if (g.rows.length) latestByLeg.set(legKey(g), { ...g, run: run.id, timestamp: run.timestamp, sha: run.sha, sha7: run.sha7, job: run.job, sample: !!run.sample });
      let t = trends.get(g.suite);
      if (!t) { t = { runIdx: new Map(), runs: [], series: {} }; trends.set(g.suite, t); }
      for (const r of g.rows) {
        if (num(r.mean) === null) continue;
        if (!t.runIdx.has(run.id)) {
          t.runIdx.set(run.id, t.runs.length);
          t.runs.push({ id: run.id, timestamp: run.timestamp, sha7: run.sha7, job: run.job, sample: !!run.sample });
        }
        const ck = caseKey(r);
        const lk = g.os + '|' + g.tfm;
        const s = (t.series[ck] ||= {});
        (s[lk] ||= []).push([t.runIdx.get(run.id), r.mean, r.error, r.alloc]);
      }
    }
  });
  const trendDir = path.join(dataDir, 'trends');
  if (fs.existsSync(trendDir)) for (const f of fs.readdirSync(trendDir)) if (f.endsWith('.json')) fs.unlinkSync(path.join(trendDir, f));
  for (const [suite, t] of trends) {
    writeJson(path.join(trendDir, suite + '.json'), { schema: SCHEMA, suite, fields: ['run', 'mean', 'error', 'alloc'], runs: t.runs, series: t.series });
  }
  const groups = [...latestByLeg.values()].sort((a, b) => legKey(a).localeCompare(legKey(b)));
  writeJson(path.join(dataDir, 'latest.json'), {
    schema: SCHEMA,
    generated: new Date().toISOString(),
    description: 'Newest result for every (suite, os, tfm) leg across all runs.',
    fields: FIELDS,
    groups: groups.map(g => ({ ...g, rows: g.rows.map(rowToArray) })),
  });
  index.suites = [...suites].sort();
  index.runs.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  index.latest = index.runs.length ? index.runs[0].id : null;
  index.updated = new Date().toISOString();
  index.schema = SCHEMA;
  writeJson(path.join(dataDir, 'index.json'), index, true);
}

// ---------------------------------------------------------------- summary

function fmtNs(ns) {
  if (ns === null || ns === undefined) return 'n/a';
  const units = [[1e9, 's'], [1e6, 'ms'], [1e3, 'us'], [1, 'ns']];
  for (const [d, u] of units) if (Math.abs(ns) >= d || d === 1) return (ns / d).toFixed(ns / d >= 100 ? 1 : 2) + ' ' + u;
  return String(ns);
}

function summaryMarkdown(run, c, siteUrl) {
  const lines = [];
  lines.push('### Benchmark results ' + (run.sample ? '(sample) ' : '') + '- ' + run.id, '');
  lines.push('| Cases | Slower | Faster | Within noise | New | Failed legs |', '|---:|---:|---:|---:|---:|---:|');
  lines.push('| ' + [c.cases, c.regressions, c.improvements, c.unchanged, c.new, c.failedLegs + ' / ' + c.legs].join(' | ') + ' |', '');
  const all = [];
  for (const g of run.groups) for (const r of g.rows) if (r.v === 'R' || r.v === 'I') all.push({ g, r, pct: (r.mean - r.prevMean) / r.prevMean * 100 });
  all.sort((a, b) => Math.abs(b.pct) - Math.abs(a.pct));
  if (all.length) {
    lines.push('Largest changes (beyond the noise band):', '', '| Suite | Benchmark | OS | TFM | Previous | Current | Delta |', '|---|---|---|---|---:|---:|---:|');
    for (const { g, r, pct } of all.slice(0, 15)) {
      lines.push('| ' + [g.suite, r.type + '.' + r.method + (r.params ? ' (' + r.params + ')' : ''), g.os, g.tfm, fmtNs(r.prevMean), fmtNs(r.mean), (pct > 0 ? '+' : '') + pct.toFixed(1) + '% ' + (r.v === 'R' ? 'slower' : 'faster')].join(' | ') + ' |');
    }
    lines.push('');
  }
  const failed = run.failures || [];
  if (failed.length) {
    lines.push('Failed or partial legs:', '');
    for (const f of failed) lines.push('- ' + f.suite + ' / ' + f.os + ' / ' + f.tfm + ': ' + (f.message || f.stage));
    lines.push('');
  }
  if (siteUrl) lines.push('Dashboard: ' + siteUrl, '');
  return lines.join('\n');
}

// ---------------------------------------------------------------- main

export function ingest(opts) {
  const dataDir = path.resolve(opts.data || 'docs/data');
  const index = loadIndex(dataDir);
  const e = process.env;
  const sample = !!opts.sample;

  if (!sample && !opts['keep-samples']) {
    for (const entry of index.runs.filter(r => r.sample)) { console.log('dropping sample run ' + entry.id); removeRun(dataDir, index, entry); }
  }

  const legs = readLegs(path.resolve(opts.input));
  if (legs.length === 0) throw new Error('No manifest.json found below ' + opts.input);
  const first = legs[0].manifest;
  const sha = String(opts.sha || first.sha || e.GITHUB_SHA || '0000000');
  const timestamp = new Date(opts.timestamp || Date.now()).toISOString();
  const runId = opts['run-id'] || first.runId || e.GITHUB_RUN_ID || null;
  const server = e.GITHUB_SERVER_URL || first.serverUrl || 'https://github.com';
  const repo = e.GITHUB_REPOSITORY || first.repository || null;

  // Re-running the aggregation for the same workflow run replaces the earlier ingestion.
  if (runId && !sample) for (const entry of index.runs.filter(r => r.runId === runId)) { console.log('replacing run ' + entry.id); removeRun(dataDir, index, entry); }

  let id = compactTimestamp(timestamp) + '_' + sha.slice(0, 7);
  for (let n = 2; index.runs.some(r => r.id === id); n++) id = compactTimestamp(timestamp) + '_' + sha.slice(0, 7) + '-' + n;
  const groups = legs.map(l => l.group).sort((a, b) => legKey(a).localeCompare(legKey(b)));
  const prior = index.runs.filter(r => r.id !== id).sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  const prevRuns = compareWithHistory(groups, prior, cachingLoader(dataDir));

  const failures = groups.filter(g => g.failure).map(g => ({ suite: g.suite, os: g.os, tfm: g.tfm, status: g.status, ...g.failure }));
  for (const g of groups) delete g.failure;
  const run = {
    schema: SCHEMA, id, timestamp, sha, sha7: sha.slice(0, 7),
    ref: opts.ref || first.ref || e.GITHUB_REF || null,
    event: opts.event || e.GITHUB_EVENT_NAME || null,
    runId, runAttempt: first.runAttempt || e.GITHUB_RUN_ATTEMPT || null,
    runUrl: runId && repo ? server + '/' + repo + '/actions/runs/' + runId : null,
    commitUrl: repo ? server + '/' + repo + '/commit/' + sha : null,
    repository: repo,
    job: opts.job || first.job || null,
    sample, note: opts.note || null,
    bdn: groups.map(g => g.bdn).find(Boolean) || null,
    prevRuns, failures, groups,
  };
  const file = 'runs/' + id + '.json';
  writeJson(path.join(dataDir, file), serializeRun(run));
  const c = counts(groups);
  index.runs = index.runs.filter(r => r.id !== id);
  index.runs.push({
    id, file, timestamp, sha, sha7: run.sha7, ref: run.ref, event: run.event, runId, runAttempt: run.runAttempt,
    runUrl: run.runUrl, commitUrl: run.commitUrl, job: run.job, sample, note: run.note,
    suites: [...new Set(groups.map(g => g.suite))].sort(),
    os: [...new Set(groups.map(g => g.os))].sort(),
    tfms: [...new Set(groups.map(g => g.tfm))].sort(),
    counts: c,
  });
  rebuildDerived(dataDir, index);

  const md = summaryMarkdown(run, c, opts['site-url']);
  if (opts.summary) fs.writeFileSync(opts.summary, md);
  if (e.GITHUB_STEP_SUMMARY) fs.appendFileSync(e.GITHUB_STEP_SUMMARY, md + '\n');
  console.log(md);
  return { id, file, counts: c };
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.rebuild) {
    const dataDir = path.resolve(opts.data || 'docs/data');
    const index = loadIndex(dataDir);
    if (opts['drop-samples']) for (const entry of index.runs.filter(r => r.sample)) removeRun(dataDir, index, entry);
    rebuildDerived(dataDir, index);
    console.log('Rebuilt derived files for ' + index.runs.length + ' run(s).');
    return;
  }
  if (!opts.input) { console.error('usage: ingest.mjs --input <dir> [--data docs/data] [--sample] | --rebuild'); process.exit(2); }
  const res = ingest(opts);
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, 'run-id=' + res.id + '\nrun-file=' + res.file + '\n');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(); } catch (err) { console.error('::error::' + (err && err.stack || err)); process.exit(1); }
}
