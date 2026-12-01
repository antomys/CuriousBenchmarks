#!/usr/bin/env node
// Validates the static site and the docs/data history store without a browser:
//  * JavaScript syntax of site/js/*.js (node --check)
//  * local <script>/<link> references in site/index.html exist; SRI hashes match
//  * index.json / latest.json / runs/*.json / trends/*.json are consistent
//  * sources/*.json (immutable source records) and runs/*.json (derived) describe exactly the same runs and
//    every derived run file carries exactly the measurements of its source record
//  * site/js/model.js runs over the real data (the same validation and code paths the dashboard uses)
//  * suites whose legs all failed (or that only have smoke-test runs) may have empty trends
//  * the benchmark catalog (scripts/benchmark-catalog.mjs) parses src/main and passes the dashboard validation
// Usage: node scripts/check-site.mjs [--data docs/data]
// Exit code 1 on any error. Dependency-free: Node.js >= 18 built-ins only.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { sourceOfDerived, canonicalJson, SOURCE_FIELDS } from './ingest.mjs';
import { buildCatalog, catalogJson, countMethods, loadNames, namesProblems } from './benchmark-catalog.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const DATA = path.resolve(ROOT, argv.includes('--data') ? argv[argv.indexOf('--data') + 1] : 'docs/data');
const SITE = path.join(ROOT, 'site');
const STRICT = argv.includes('--strict'); // catalog problems are errors only with --strict (pages.yml); elsewhere notes, so they never block committing results
const errors = [];
const notes = [];
const err = m => errors.push(m);

// 1. JavaScript syntax
for (const f of fs.readdirSync(path.join(SITE, 'js')).filter(f => f.endsWith('.js'))) {
  try { execFileSync(process.execPath, ['--check', path.join(SITE, 'js', f)], { stdio: 'pipe' }); }
  catch (e) { err('syntax error in site/js/' + f + ': ' + String(e.stderr || e.message)); }
}

// 2. index.html references and SRI
const html = fs.readFileSync(path.join(SITE, 'index.html'), 'utf8');
for (const m of html.matchAll(/<(script|link|img)\b[^>]*?(?:src|href)="([^"]+)"[^>]*>/g)) {
  const ref = m[2];
  if (/^(https?:)?\/\//.test(ref) || ref.startsWith('#') || ref.startsWith('data:')) continue;
  const file = path.join(SITE, ref);
  if (!fs.existsSync(file)) { err('site/index.html references missing file ' + ref); continue; }
  const integ = /integrity="([^"]+)"/.exec(m[0]);
  if (integ) {
    const [alg, expected] = integ[1].split(/-(.*)/s);
    const actual = crypto.createHash(alg).update(fs.readFileSync(file)).digest('base64');
    if (actual !== expected) err('SRI mismatch for ' + ref + ': expected ' + expected + ', file has ' + actual);
  }
}

// 3. data consistency
function readJson(rel) {
  const f = path.join(DATA, rel);
  if (!fs.existsSync(f)) { err('missing data file ' + rel); return null; }
  try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { err('invalid JSON in ' + rel + ': ' + e.message); return null; }
}
const require = createRequire(import.meta.url);
const M = require(path.join(SITE, 'js', 'model.js'));
const VERDICTS = M.VERDICT_CODES;
const order = (a, b) => String(a.timestamp).localeCompare(String(b.timestamp)) ||
  (a.runId ?? -1) - (b.runId ?? -1) || (a.runAttempt ?? 0) - (b.runAttempt ?? 0) || String(a.id).localeCompare(String(b.id));

if (!fs.existsSync(path.join(DATA, 'index.json'))) {
  notes.push('no docs/data/index.json yet - data checks skipped');
} else {
  const rawIndex = readJson('index.json');
  const latest = readJson('latest.json');
  if (rawIndex) {
    let index = null;
    try { index = M.sanitizeIndex(JSON.parse(JSON.stringify(rawIndex))); } catch (e) { err(e.message); }
    if (index) {
      for (const i of index.issues) err('dashboard validation: ' + i);
      if (index.runs.length !== rawIndex.runs.length) err('index.json: ' + (rawIndex.runs.length - index.runs.length) + ' run(s) rejected by the dashboard validation');
    }
    const runs = rawIndex.runs || [];
    const byId = new Map(runs.map(r => [r.id, r]));
    const ids = new Set();
    // every run file must be listed (runs/ is the source of truth)
    const runDir = path.join(DATA, 'runs');
    const files = fs.existsSync(runDir) ? fs.readdirSync(runDir).filter(f => f.endsWith('.json')) : [];
    for (const f of files) if (!byId.has(f.replace(/\.json$/, ''))) err('runs/' + f + ' is not listed in index.json (run ingest.mjs --rebuild)');
    const srcDir = path.join(DATA, 'sources');
    const sources = fs.existsSync(srcDir) ? fs.readdirSync(srcDir).filter(f => f.endsWith('.json')) : [];
    for (const f of sources) if (!byId.has(f.replace(/\.json$/, ''))) err('sources/' + f + ' is not listed in index.json (run ingest.mjs --rebuild)');
    const attempts = new Map();
    let prev = null;
    for (const r of runs) {
      for (const k of ['id', 'file', 'timestamp', 'sha7', 'counts']) if (r[k] === undefined) err('index.json run ' + r.id + ': missing ' + k);
      if (ids.has(r.id)) err('index.json: duplicate run id ' + r.id);
      ids.add(r.id);
      if (prev && order(prev, r) < 0) err('index.json: runs must be sorted newest first (by trigger time, run id, attempt)');
      prev = r;
      if (r.runId !== null && r.runId !== undefined) {
        const k = r.runId + '/' + r.runAttempt;
        if (attempts.has(k)) err('index.json: run ' + r.runId + ' attempt ' + r.runAttempt + ' stored twice (' + attempts.get(k) + ', ' + r.id + ')');
        attempts.set(k, r.id);
      }
      const run = readJson(r.file);
      if (!run) continue;
      if (run.id !== r.id) err(r.file + ': id mismatch');
      const src = readJson('sources/' + r.id + '.json');
      if (src) {
        if (src.id !== r.id) err('sources/' + r.id + '.json: id mismatch');
        if (JSON.stringify(src.fields) !== JSON.stringify(SOURCE_FIELDS)) err('sources/' + r.id + '.json: unexpected fields (comparison data does not belong in a source record)');
        for (const k of ['prevRuns', 'superseded']) if (k in src) err('sources/' + r.id + '.json: contains derived field ' + k);
        try { if (canonicalJson(sourceOfDerived(run)) !== canonicalJson(src)) err(r.file + ' does not match its source record sources/' + r.id + '.json (run ingest.mjs --rebuild)'); }
        catch (e) { err(r.file + ': ' + e.message); }
      }
      if (!Array.isArray(run.fields) || !Array.isArray(run.groups)) { err(r.file + ': fields/groups missing'); continue; }
      for (const g of run.groups) {
        for (const k of ['suite', 'os', 'tfm', 'rows']) if (g[k] === undefined) err(r.file + ': group missing ' + k);
        for (const row of g.rows || []) if (!Array.isArray(row) || row.length !== run.fields.length) { err(r.file + ': row width mismatch in ' + g.suite + '/' + g.os + '/' + g.tfm); break; }
        if (g.status === 'failed' && !(run.failures || []).some(f => f.suite === g.suite && f.os === g.os && f.tfm === g.tfm)) err(r.file + ': failed group ' + g.suite + '/' + g.os + '/' + g.tfm + ' has no failure entry');
      }
      for (const p of run.prevRuns || []) {
        const pr = byId.get(p);
        if (!pr) { err(r.file + ': prevRuns references unknown run ' + p); continue; }
        if (order(pr, r) >= 0) err(r.file + ': prevRuns references a run that is not earlier: ' + p);
        if (pr.superseded) err(r.file + ': prevRuns references superseded run ' + p);
      }
      if (r.counts && r.counts.plannedLegs !== null && r.counts.plannedLegs !== undefined && r.counts.legs < r.counts.plannedLegs) err(r.id + ': fewer legs (' + r.counts.legs + ') than planned (' + r.counts.plannedLegs + ')');
      if (r.counts && r.counts.legs !== run.groups.length) err(r.id + ': counts.legs ' + r.counts.legs + ' != groups ' + run.groups.length);
      // exercise dashboard model code on the run (same validation the browser applies)
      try { M.normalize(run); } catch (e) { err(r.file + ': ' + e.message); continue; }
      for (const i of run.issues) err(r.file + ': dashboard validation: ' + i);
      const rows = M.flatten(run.groups);
      for (const row of rows) {
        if (!VERDICTS.includes(row.v) || !VERDICTS.includes(row.va)) err(r.file + ': invalid verdict in ' + M.caseLabel(row, true));
        if (row.v === 'X' && M.isNum(row.mean)) err(r.file + ': "unavailable" verdict on a measured case');
        if (row.v !== 'X' && !M.isNum(row.mean)) err(r.file + ': unmeasured case not marked unavailable: ' + M.caseLabel(row, true));
        if (row.prev !== null && !(row.prev < (run.prevRuns || []).length)) err(r.file + ': prev index out of range');
      }
      const cnt = M.countVerdicts(rows);
      if (cnt.total !== r.counts.cases) err(r.id + ': counts.cases ' + r.counts.cases + ' != rows ' + cnt.total);
      if (cnt.R !== r.counts.regressions || cnt.I !== r.counts.improvements || cnt.X !== (r.counts.unavailable || 0)) err(r.id + ': verdict counts differ from rows');
      M.legMatrix(run.groups, run.failures);
      for (const row of rows) { M.fmtTime(row.mean); M.fmtBytes(row.alloc); M.fmtPct(M.deltaPct(row.mean, row.prevMean)); }
      r._run = run;
    }
    const headline = runs.find(r => !r.smoke && !r.superseded) || runs[0];
    if (runs.length && rawIndex.latest !== headline.id) err('index.json: latest must equal the newest non-smoke, non-superseded run id (' + headline.id + ')');
    for (const s of rawIndex.suites || []) {
      const t = readJson('trends/' + s + '.json');
      if (!t) continue;
      try { M.sanitizeTrend(t); } catch (e) { err('trends/' + s + ': ' + e.message); continue; }
      for (const i of t.issues) err('trends/' + s + ': dashboard validation: ' + i);
      const keys = Object.keys(t.series || {});
      if (!keys.length) {
        // Accepted only when no comparable run has a measurement of a non-failed leg for the suite (all legs failed,
        // smoke-only or superseded); the dashboard shows an empty state for it.
        const measured = runs.filter(r => !r.superseded && r._run).some(r => r._run.groups.some(g => g.suite === s && g.status !== 'failed' && !M.isSmokeJob(g.job ?? r.job) && g.rows.some(x => M.isNum(x.mean))));
        if (measured) err('trends/' + s + '.json: no series although comparable measurements exist');
        else notes.push('trends/' + s + '.json: no comparable measurements yet (failure-backed or smoke-only suite)');
      }
      for (const k of keys) {
        const d = M.trendData(t, k, 'mean');
        if (d.labels.length !== t.runs.length) err('trends/' + s + ': label count mismatch');
        for (const lk of Object.keys(t.series[k])) for (const p of t.series[k][lk]) if (p[0] < 0 || p[0] >= t.runs.length) err('trends/' + s + ': run index out of range');
      }
      for (const tr of t.runs) { const r = byId.get(tr.id); if (!r) err('trends/' + s + ': unknown run ' + tr.id); else if (r.smoke || r.superseded) err('trends/' + s + ': includes smoke/superseded run ' + tr.id); }
    }
    notes.push(runs.length + ' run(s), ' + (rawIndex.suites || []).length + ' suite(s), samples: ' + runs.filter(r => r.sample).length + ', smoke: ' + runs.filter(r => r.smoke).length);
  }
  if (latest) {
    try { M.normalize(latest); } catch (e) { err('latest.json: ' + e.message); }
    for (const i of latest.issues || []) err('latest.json: dashboard validation: ' + i);
    for (const g of latest.groups || []) {
      if (M.isSmokeJob(g.job)) err('latest.json: contains smoke-test group ' + g.suite + '/' + g.os + '/' + g.tfm);
      if (!g.rows.some(r => M.isNum(r.mean))) err('latest.json: group without measurements ' + g.suite + '/' + g.os + '/' + g.tfm);
      if (g.status === 'failed') err('latest.json: contains failed group ' + g.suite + '/' + g.os + '/' + g.tfm);
    }
    const suites = M.uniq((latest.groups || []).map(g => g.suite));
    for (const s of suites) {
      for (const os of M.axisValues(latest.groups, s, 'os')) M.barData(latest.groups.filter(g => g.suite === s && g.os === os)[0].rows, 'mean');
      M.pairAcross(M.comparableGroups(latest.groups, s, 'tfm', 'ubuntu').fresh, s, 'tfm', 'ubuntu');
      M.pairAcross(M.comparableGroups(latest.groups, s, 'os', 'net11.0').fresh, s, 'os', 'net11.0');
    }
    notes.push('latest.json: ' + (latest.groups || []).length + ' leg(s)');
  }
}

// 4. benchmark catalog (generated into data/catalog.json by build-site.mjs)
let catalog = null;
function catalogProblem(m) { if (STRICT) err('catalog: ' + m); else notes.push('catalog problem (not blocking without --strict): ' + m); }
const SRC = path.join(ROOT, 'src', 'main');
if (fs.existsSync(SRC)) {
  try {
    const raw = buildCatalog(SRC, 'src/main');
    catalog = M.sanitizeCatalog(JSON.parse(catalogJson(raw)));
    for (const i of catalog.issues) catalogProblem('dashboard validation: ' + i);
    if (!countMethods(raw)) catalogProblem('no [Benchmark] methods found in src/main');
    notes.push('catalog: ' + Object.keys(raw.suites).length + ' suite(s), ' + countMethods(raw) + ' benchmark method(s)');
  } catch (e) { catalogProblem(e.message); }
}
if (catalog && fs.existsSync(path.join(DATA, 'latest.json'))) {
  // Not an error: a missing entry only means the UI shows the readable label without a source card.
  try {
    const rows = M.flatten(M.normalize(JSON.parse(fs.readFileSync(path.join(DATA, 'latest.json'), 'utf8'))).groups);
    const keys = M.uniq(rows.map(r => r.suite + '|' + r.type + '|' + r.method));
    const missing = keys.filter(k => { const [s, t, m] = k.split('|'); return !M.catalogEntry(catalog, s, t, m); });
    notes.push('catalog covers ' + (keys.length - missing.length) + ' of ' + keys.length + ' benchmark(s) in latest.json' + (missing.length ? ' (missing: ' + missing.slice(0, 5).join(', ') + ')' : ''));
    const unnamed = namesProblems(loadNames(), keys);
    notes.push(unnamed.length
      ? unnamed.length + ' benchmark(s) without a curated name in scripts/benchmark-names.json (shown with a readable method name instead): ' + unnamed.slice(0, 5).join(', ')
      : 'every benchmark in latest.json has a curated name');
  } catch (e) { /* latest.json problems are reported above */ }
}

// 5. model sanity
const expect = (a, b, what) => { if (a !== b) err('model.' + what + ': expected ' + JSON.stringify(b) + ', got ' + JSON.stringify(a)); };
expect(M.fmtTime(1234), '1.23\u00A0\u00B5s', 'fmtTime');
expect(M.fmtBytes(2048), '2\u00A0KB', 'fmtBytes');
expect(M.classify({ mean: 100, error: 1 }, { mean: 120, error: 1 }, 'mean'), 'R', 'classify(slower)');
expect(M.classify({ mean: 100, error: 10 }, { mean: 115, error: 1 }, 'mean'), 'U', 'classify(noisy)');
expect(JSON.stringify(M.pickWinner([0, 64, null], ['a', 'b', 'c'])), JSON.stringify({ best: 0, winners: ['a'] }), 'pickWinner(zero wins)');
expect(M.pickWinner([5, null], ['a', 'b']), null, 'pickWinner(needs two)');
expect(M.ratio(64, 0), null, 'ratio(zero reference)');
expect(M.ratio(0, 0), 1, 'ratio(both zero)');
expect(M.splitCaseKey('T|M|a=1|2, b=3').params, 'a=1|2, b=3', 'splitCaseKey(pipe in params)');
expect(M.safeUrl('javascript:alert(1)'), null, 'safeUrl(javascript:)');
expect(M.safeUrl('//evil.example/x'), null, 'safeUrl(protocol-relative)');
expect(M.safeUrl('http://example.com/'), null, 'safeUrl(http:)');
expect(M.safeUrl('https://github.com/a/b'), 'https://github.com/a/b', 'safeUrl(https)');
expect(M.safeUrl('data/index.json'), 'data/index.json', 'safeUrl(relative)');
expect(M.fmtDate('<img src=x onerror=alert(1)>'), 'n/a', 'fmtDate(invalid)');
expect(M.humanize('CollectionCountExists'), 'Collection count exists', 'humanize');
expect(M.paramsLabel('Size=10000'), 'Size 10,000', 'paramsLabel');
expect(M.sanitizeCatalog({ suites: { 'Benchmarks.X': { C: { methods: { M: { sourcePath: 'src/main/../x.cs' } } } } } }).suites['Benchmarks.X'].C.methods.M.sourcePath, null, 'sanitizeCatalog(path traversal)');

for (const n of notes) console.log('note: ' + n);
if (errors.length) { for (const e of errors) console.error('::error::' + e); process.exit(1); }
console.log('site and data OK');
