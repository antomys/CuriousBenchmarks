#!/usr/bin/env node
// Validates the static site and the docs/data history store without a browser:
//  * JavaScript syntax of site/js/*.js (node --check)
//  * local <script>/<link> references in site/index.html exist; SRI hashes match
//  * index.json / latest.json / runs/*.json / trends/*.json are consistent
//  * site/js/model.js runs over the real data (the same code paths the dashboard uses)
// Usage: node scripts/check-site.mjs [--data docs/data]
// Exit code 1 on any error. Dependency-free: Node.js >= 18 built-ins only.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const DATA = path.resolve(ROOT, argv.includes('--data') ? argv[argv.indexOf('--data') + 1] : 'docs/data');
const SITE = path.join(ROOT, 'site');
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

if (!fs.existsSync(path.join(DATA, 'index.json'))) {
  notes.push('no docs/data/index.json yet - data checks skipped');
} else {
  const index = readJson('index.json');
  const latest = readJson('latest.json');
  if (index) {
    if (!Array.isArray(index.runs)) err('index.json: runs must be an array');
    const ids = new Set();
    let prevTs = null;
    for (const r of index.runs || []) {
      for (const k of ['id', 'file', 'timestamp', 'sha7', 'counts']) if (r[k] === undefined) err('index.json run ' + r.id + ': missing ' + k);
      if (ids.has(r.id)) err('index.json: duplicate run id ' + r.id);
      ids.add(r.id);
      if (prevTs && r.timestamp > prevTs) err('index.json: runs must be sorted newest first');
      prevTs = r.timestamp;
      const run = readJson(r.file);
      if (!run) continue;
      if (run.id !== r.id) err(r.file + ': id mismatch');
      if (!Array.isArray(run.fields) || !Array.isArray(run.groups)) { err(r.file + ': fields/groups missing'); continue; }
      for (const g of run.groups) {
        for (const k of ['suite', 'os', 'tfm', 'rows']) if (g[k] === undefined) err(r.file + ': group missing ' + k);
        for (const row of g.rows || []) if (!Array.isArray(row) || row.length !== run.fields.length) { err(r.file + ': row width mismatch in ' + g.suite + '/' + g.os + '/' + g.tfm); break; }
      }
      for (const p of run.prevRuns || []) if (!ids.has(p) && !(index.runs || []).some(x => x.id === p)) err(r.file + ': prevRuns references unknown run ' + p);
      // exercise dashboard model code on the run
      M.normalize(run);
      const rows = M.flatten(run.groups);
      const cnt = M.countVerdicts(rows);
      if (cnt.total !== r.counts.cases) err(r.id + ': counts.cases ' + r.counts.cases + ' != rows ' + cnt.total);
      if (cnt.R !== r.counts.regressions || cnt.I !== r.counts.improvements) err(r.id + ': regression/improvement counts differ from rows');
      M.legMatrix(run.groups, run.failures);
      for (const row of rows) { M.fmtTime(row.mean); M.fmtBytes(row.alloc); M.fmtPct(M.deltaPct(row.mean, row.prevMean)); }
    }
    if (index.runs && index.runs.length && index.latest !== index.runs[0].id) err('index.json: latest must equal the newest run id');
    for (const s of index.suites || []) {
      const t = readJson('trends/' + s + '.json');
      if (!t) continue;
      const keys = Object.keys(t.series || {});
      if (!keys.length) err('trends/' + s + '.json: no series');
      for (const k of keys) {
        const d = M.trendData(t, k, 'mean');
        if (d.labels.length !== t.runs.length) err('trends/' + s + ': label count mismatch');
        for (const lk of Object.keys(t.series[k])) for (const p of t.series[k][lk]) if (p[0] < 0 || p[0] >= t.runs.length) err('trends/' + s + ': run index out of range');
      }
    }
    notes.push(index.runs.length + ' run(s), ' + (index.suites || []).length + ' suite(s), samples: ' + index.runs.filter(r => r.sample).length);
  }
  if (latest) {
    M.normalize(latest);
    const suites = M.uniq(latest.groups.map(g => g.suite));
    for (const s of suites) {
      for (const os of M.axisValues(latest.groups, s, 'os')) M.barData(latest.groups.filter(g => g.suite === s && g.os === os)[0].rows, 'mean');
      M.pairAcross(latest.groups, s, 'tfm', 'ubuntu');
      M.pairAcross(latest.groups, s, 'os', 'net11.0');
    }
    notes.push('latest.json: ' + latest.groups.length + ' leg(s)');
  }
}

// 4. model sanity
const expect = (a, b, what) => { if (a !== b) err('model.' + what + ': expected ' + JSON.stringify(b) + ', got ' + JSON.stringify(a)); };
expect(M.fmtTime(1234), '1.23\u00A0\u00B5s', 'fmtTime');
expect(M.fmtBytes(2048), '2\u00A0KB', 'fmtBytes');
expect(M.classify({ mean: 100, error: 1 }, { mean: 120, error: 1 }, 'mean'), 'R', 'classify(slower)');
expect(M.classify({ mean: 100, error: 10 }, { mean: 115, error: 1 }, 'mean'), 'U', 'classify(noisy)');

for (const n of notes) console.log('note: ' + n);
if (errors.length) { for (const e of errors) console.error('::error::' + e); process.exit(1); }
console.log('site and data OK');
