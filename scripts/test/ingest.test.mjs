// Tests for scripts/ingest.mjs (and the data helpers it shares with the dashboard).
// Run: node --test scripts/test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { ingest, parseReport, prune, rebuildAll, loadRunFile } from '../ingest.mjs';
import { verifyArtifacts } from '../verify-bdn.mjs';
import { resolveOut } from '../build-site.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const M = createRequire(import.meta.url)(path.join(ROOT, 'site', 'js', 'model.js'));
const SHA = n => String(n).padStart(7, '0').repeat(6).slice(0, 40).replace(/[^0-9a-f]/g, 'a');

const temps = [];
function tmp(name) { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-' + name + '-')); temps.push(d); return d; }
process.on('exit', () => { for (const d of temps) fs.rmSync(d, { recursive: true, force: true }); });

/** BenchmarkDotNet-like full-compressed report. */
function report(cases) {
  return {
    HostEnvironmentInfo: { RuntimeVersion: '.NET 11.0.0', ProcessorName: 'Test CPU', OsVersion: 'Test OS', Architecture: 'X64', BenchmarkDotNetVersion: '0.15.8' },
    Benchmarks: cases.map(c => ({
      DisplayInfo: c.type + '.' + c.method + ': ' + (c.job || 'ShortRun') + '(IterationCount=3)',
      Type: c.type, Method: c.method, Parameters: c.params || '', FullName: c.type + '.' + c.method,
      Statistics: c.noStats ? null : { Mean: c.mean, Median: c.mean, StandardDeviation: (c.error || 0) / 3, ConfidenceInterval: { Margin: c.error ?? 1 } },
      Memory: { Gen0Collections: 0, Gen1Collections: 0, Gen2Collections: 0, TotalOperations: 1000, BytesAllocatedPerOperation: c.alloc ?? 0 },
      Metrics: c.noMetrics ? [] : [{ Value: c.alloc ?? 0, Descriptor: { Id: 'Allocated Memory' } }, { Value: 0, Descriptor: { Id: 'Gen0Collects' } }],
    })),
  };
}

/** Writes one leg (manifest + optional report) below inputDir. */
function leg(inputDir, { suite = 'Benchmarks.A', os: o = 'ubuntu', tfm = 'net11.0', job = 'short', cases = null, status = {} }) {
  const dir = path.join(inputDir, 'bdn-' + o + '-' + tfm + '-' + suite);
  fs.mkdirSync(path.join(dir, 'results'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ suite, os: o, tfm, job, status: { build: 'success', bench: 'success', verify: 'success', ...status } }));
  if (cases) fs.writeFileSync(path.join(dir, 'results', suite + '.X-report-full-compressed.json'), JSON.stringify(report(cases)));
  return dir;
}

const c1 = (mean, extra = {}) => [{ type: 'T', method: 'M', params: 'N=1', mean, error: 1, alloc: 0, ...extra }];

function run(data, input, { runId, attempt = 1, ts, sha = SHA(runId || 1), job = 'short', plan = null }) {
  let planFile;
  if (plan) { planFile = path.join(input, '..', 'plan-' + path.basename(input) + '.json'); fs.writeFileSync(planFile, JSON.stringify(plan)); }
  return ingest({ input, data, job, sha, timestamp: ts, 'run-id': runId === undefined ? undefined : String(runId), 'run-attempt': String(attempt), plan: planFile, env: {}, quiet: true, now: '2026-01-01T00:00:00.000Z' });
}

function newInput(base, name, legs) {
  const dir = path.join(base, name);
  for (const l of legs) leg(dir, l);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

const index = data => JSON.parse(fs.readFileSync(path.join(data, 'index.json'), 'utf8'));
const runFile = (data, id) => loadRunFile(path.join(data, 'runs', id + '.json'));
const rowOf = (data, id, suite = 'Benchmarks.A') => runFile(data, id).groups.find(g => g.suite === suite).rows[0];

function checkSite(data) {
  return execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'check-site.mjs'), '--data', data], { encoding: 'utf8' });
}

test('a suite whose legs all failed is stored, has an empty trend and passes check-site', () => {
  const base = tmp('failed'); const data = path.join(base, 'data');
  const input = newInput(base, 'in', [
    { suite: 'Benchmarks.A', tfm: 'net10.0', cases: c1(100) },
    { suite: 'Benchmarks.A', tfm: 'net11.0', cases: c1(90) },
    { suite: 'Benchmarks.B', tfm: 'net10.0', status: { build: 'failure', bench: 'skipped', verify: 'skipped' } },
    { suite: 'Benchmarks.B', tfm: 'net11.0', status: { bench: 'failure', verify: 'failure' } },
  ]);
  const res = run(data, input, { runId: 10, ts: '2026-01-10T00:00:00Z' });
  assert.equal(res.counts.failedLegs, 2);
  const r = runFile(data, res.id);
  assert.deepEqual(r.failures.map(f => f.stage).sort(), ['benchmark', 'build']);
  const trend = JSON.parse(fs.readFileSync(path.join(data, 'trends', 'Benchmarks.B.json'), 'utf8'));
  assert.deepEqual(trend.series, {});
  assert.ok(index(data).suites.includes('Benchmarks.B'));
  assert.match(checkSite(data), /site and data OK/);
});

test('planned legs without an artifact become "missing artifact" failures', () => {
  const base = tmp('missing'); const data = path.join(base, 'data');
  const input = newInput(base, 'in', [
    { suite: 'Benchmarks.A', tfm: 'net10.0', cases: c1(100) },
    { suite: 'Benchmarks.A', tfm: 'net11.0', cases: c1(100) },
    { suite: 'Benchmarks.B', tfm: 'net10.0', cases: c1(100) },
  ]);
  const plan = { suites: ['Benchmarks.A', 'Benchmarks.B'], tfms: ['net10.0', 'net11.0'], oses: ['ubuntu'], job: 'short' };
  const res = run(data, input, { runId: 11, ts: '2026-01-11T00:00:00Z', plan });
  assert.equal(res.counts.legs, 4);
  assert.equal(res.counts.plannedLegs, 4);
  assert.equal(res.counts.missingLegs, 1);
  assert.equal(res.counts.failedLegs, 1);
  const f = runFile(data, res.id).failures;
  assert.equal(f.length, 1);
  assert.deepEqual([f[0].suite, f[0].os, f[0].tfm, f[0].stage], ['Benchmarks.B', 'ubuntu', 'net11.0', 'missing-artifact']);
  // an empty input directory still records every planned leg as missing
  const empty = path.join(base, 'empty'); fs.mkdirSync(empty);
  const res2 = run(data, empty, { runId: 12, ts: '2026-01-12T00:00:00Z', plan });
  assert.equal(res2.counts.missingLegs, 4);
  assert.match(checkSite(data), /site and data OK/);
});

test('a re-run of an older workflow run is inserted chronologically without renaming later runs', () => {
  const base = tmp('rerun'); const data = path.join(base, 'data');
  const a = run(data, newInput(base, 'a', [{ cases: c1(100) }]), { runId: 100, ts: '2026-02-01T00:00:00Z' });
  const c = run(data, newInput(base, 'c', [{ cases: c1(200) }]), { runId: 300, ts: '2026-02-03T00:00:00Z' });
  assert.equal(rowOf(data, c.id).v, 'R');
  assert.deepEqual(runFile(data, c.id).prevRuns, [a.id]);

  // Older run 200 (triggered between A and C) arrives last, as attempt 2 after a re-run.
  const b = run(data, newInput(base, 'b', [{ cases: c1(195) }]), { runId: 200, attempt: 2, ts: '2026-02-02T00:00:00Z' });
  const ids = index(data).runs.map(r => r.id);
  assert.deepEqual(ids, [c.id, b.id, a.id], 'newest first by trigger time');
  assert.ok(fs.existsSync(path.join(data, 'runs', a.id + '.json')) && fs.existsSync(path.join(data, 'runs', c.id + '.json')), 'earlier ids keep their files');
  assert.deepEqual(runFile(data, c.id).prevRuns, [b.id], 'later run re-compared with the inserted run');
  assert.equal(rowOf(data, c.id).prevMean, 195);
  assert.equal(rowOf(data, c.id).v, 'U');
  assert.deepEqual(runFile(data, b.id).prevRuns, [a.id]);

  // Re-ingesting the same (run id, attempt) replaces it in place: same id, no duplicate.
  const b2 = run(data, newInput(base, 'b2', [{ cases: c1(198) }]), { runId: 200, attempt: 2, ts: '2026-02-02T05:00:00Z' });
  assert.equal(b2.id, b.id);
  assert.equal(index(data).runs.length, 3);
  assert.equal(rowOf(data, c.id).prevMean, 198, 'later run re-compared with the replaced data');

  // A newer attempt of run 100 supersedes attempt 1; nothing uses the superseded attempt as baseline.
  const a2 = run(data, newInput(base, 'a2', [{ cases: c1(150) }]), { runId: 100, attempt: 2, ts: '2026-02-01T00:00:00Z' });
  const idx = index(data);
  assert.equal(idx.runs.find(r => r.id === a.id).superseded, a2.id);
  assert.deepEqual(runFile(data, b.id).prevRuns, [a2.id]);
  assert.deepEqual(idx.runs.map(r => r.id), [c.id, b.id, a2.id, a.id]);
  assert.match(checkSite(data), /site and data OK/);
});

test('dry (smoke) runs are isolated from short runs, latest.json and trends', () => {
  const base = tmp('dry'); const data = path.join(base, 'data');
  const s1 = run(data, newInput(base, 's1', [{ cases: c1(100) }]), { runId: 1, ts: '2026-03-01T00:00:00Z' });
  const d1 = run(data, newInput(base, 'd1', [{ job: 'dry', cases: c1(1000, { error: null }) }]), { runId: 2, ts: '2026-03-02T00:00:00Z', job: 'dry' });
  const s2 = run(data, newInput(base, 's2', [{ cases: c1(101) }]), { runId: 3, ts: '2026-03-03T00:00:00Z' });
  const d2 = run(data, newInput(base, 'd2', [{ job: 'dry', cases: c1(1200, { error: null }) }]), { runId: 4, ts: '2026-03-04T00:00:00Z', job: 'dry' });
  assert.equal(rowOf(data, d1.id).v, 'N', 'first dry run has no dry baseline (never a short one)');
  assert.deepEqual(runFile(data, s2.id).prevRuns, [s1.id], 'short compares with short, skipping the dry run');
  assert.equal(rowOf(data, s2.id).v, 'U');
  assert.deepEqual(runFile(data, d2.id).prevRuns, [d1.id], 'dry compares with dry');
  const idx = index(data);
  assert.equal(idx.runs.find(r => r.id === d2.id).smoke, true);
  assert.equal(idx.latest, s2.id, 'headline run is the newest non-smoke run');
  const latest = JSON.parse(fs.readFileSync(path.join(data, 'latest.json'), 'utf8'));
  assert.equal(latest.groups.length, 1);
  assert.equal(latest.groups[0].run, s2.id);
  const trend = JSON.parse(fs.readFileSync(path.join(data, 'trends', 'Benchmarks.A.json'), 'utf8'));
  assert.deepEqual(trend.runs.map(r => r.id), [s1.id, s2.id]);
  // medium is a separate baseline and a separate trend series
  const m1 = run(data, newInput(base, 'm1', [{ job: 'medium', cases: c1(300) }]), { runId: 5, ts: '2026-03-05T00:00:00Z', job: 'medium' });
  assert.equal(rowOf(data, m1.id).v, 'N');
  const t2 = JSON.parse(fs.readFileSync(path.join(data, 'trends', 'Benchmarks.A.json'), 'utf8'));
  assert.deepEqual(Object.keys(t2.series['T|M|N=1']).sort(), ['ubuntu|net11.0', 'ubuntu|net11.0|medium']);
  assert.match(checkSite(data), /site and data OK/);
});

test('a missing measurement with an earlier value is "unavailable", not "new"; missing GC fields stay null', () => {
  const base = tmp('null'); const data = path.join(base, 'data');
  run(data, newInput(base, 'r1', [{ cases: [...c1(100), { type: 'T', method: 'Other', mean: 5, error: 1, alloc: 8 }] }]), { runId: 1, ts: '2026-04-01T00:00:00Z' });
  const r2 = run(data, newInput(base, 'r2', [{ cases: [...c1(0, { noStats: true }), { type: 'T', method: 'Other', mean: 5, error: 1, alloc: 8 }] }]), { runId: 2, ts: '2026-04-02T00:00:00Z' });
  const row = runFile(data, r2.id).groups[0].rows.find(r => r.method === 'M');
  assert.equal(row.mean, null);
  assert.equal(row.v, 'X');
  assert.equal(row.prevMean, 100, 'the previous value is still shown');
  assert.equal(r2.counts.unavailable, 1);
  assert.equal(r2.counts.new, 0);
  assert.equal(runFile(data, r2.id).groups[0].status, 'partial');
  const latest = JSON.parse(fs.readFileSync(path.join(data, 'latest.json'), 'utf8'));
  assert.equal(latest.groups[0].run, r2.id, 'a partial leg with measurements is still the latest');

  const rep = parseReport({ Benchmarks: [{ Type: 'T', Method: 'M', Statistics: { Mean: 1 }, Memory: { TotalOperations: 10, BytesAllocatedPerOperation: 0 }, Metrics: [] }] });
  assert.equal(rep.rows[0].gen0, null, 'missing Gen0Collections is unknown, not 0');
  assert.equal(rep.rows[0].alloc, 0);
  assert.match(checkSite(data), /site and data OK/);
});

test('zero allocations are real values: verdicts, winners and ratios', () => {
  const base = tmp('zero'); const data = path.join(base, 'data');
  run(data, newInput(base, 'r1', [{ cases: c1(100, { alloc: 0 }) }]), { runId: 1, ts: '2026-05-01T00:00:00Z' });
  const r2 = run(data, newInput(base, 'r2', [{ cases: c1(100, { alloc: 0 }) }]), { runId: 2, ts: '2026-05-02T00:00:00Z' });
  assert.equal(rowOf(data, r2.id).va, 'U');
  const r3 = run(data, newInput(base, 'r3', [{ cases: c1(100, { alloc: 64 }) }]), { runId: 3, ts: '2026-05-03T00:00:00Z' });
  assert.equal(rowOf(data, r3.id).va, 'R');
  assert.equal(rowOf(data, r3.id).prevAlloc, 0);
  // dashboard helpers
  assert.deepEqual(M.pickWinner([0, 64, 32], ['ubuntu', 'windows', 'macos']), { best: 0, winners: ['ubuntu'] });
  assert.deepEqual(M.pickWinner([0, 0, null], ['ubuntu', 'windows', 'macos']), { best: 0, winners: ['ubuntu', 'windows'] });
  assert.equal(M.pickWinner([0, null, null], ['ubuntu', 'windows', 'macos']), null, 'a winner needs two measurements');
  assert.equal(M.ratio(64, 0), null, 'zero denominator -> n/a');
  assert.equal(M.ratio(0, 0), 1);
  assert.equal(M.deltaPct(64, 0), null);
  assert.equal(M.classify({ alloc: 0 }, { alloc: 64 }, 'alloc'), 'R');
});

test('--prune removes runs and recomputes comparisons', () => {
  const base = tmp('prune'); const data = path.join(base, 'data');
  const a = run(data, newInput(base, 'a', [{ cases: c1(100) }]), { runId: 1, ts: '2026-06-01T00:00:00Z' });
  const b = run(data, newInput(base, 'b', [{ cases: c1(200) }]), { runId: 2, ts: '2026-06-02T00:00:00Z' });
  const c = run(data, newInput(base, 'c', [{ cases: c1(210) }]), { runId: 3, ts: '2026-06-03T00:00:00Z' });
  assert.deepEqual(runFile(data, c.id).prevRuns, [b.id]);
  prune(data, [b.id], { now: '2026-01-01T00:00:00.000Z' });
  assert.ok(!fs.existsSync(path.join(data, 'runs', b.id + '.json')));
  assert.deepEqual(runFile(data, c.id).prevRuns, [a.id]);
  assert.equal(rowOf(data, c.id).v, 'R');
  assert.deepEqual(index(data).runs.map(r => r.id), [c.id, a.id]);
  assert.throws(() => prune(data, ['../index']), /invalid run id/);
  assert.throws(() => prune(data, ['nope']), /unknown run id/);
  // CLI form
  execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'ingest.mjs'), '--prune', a.id, '--data', data]);
  assert.deepEqual(index(data).runs.map(r => r.id), [c.id]);
  assert.equal(rowOf(data, c.id).v, 'N');
  assert.match(checkSite(data), /site and data OK/);
});

test('rebuild is idempotent', () => {
  const base = tmp('idem'); const data = path.join(base, 'data');
  run(data, newInput(base, 'a', [{ cases: c1(100) }]), { runId: 1, ts: '2026-07-01T00:00:00Z' });
  run(data, newInput(base, 'b', [{ cases: c1(120) }]), { runId: 2, ts: '2026-07-02T00:00:00Z' });
  const snap = () => fs.readdirSync(path.join(data, 'runs')).map(f => fs.readFileSync(path.join(data, 'runs', f), 'utf8')).join('');
  const before = snap();
  rebuildAll(data, { now: '2026-01-01T00:00:00.000Z' });
  assert.equal(snap(), before);
});

test('verify-bdn fails on missing reports and on cases without statistics', () => {
  const base = tmp('verify');
  assert.equal(verifyArtifacts(path.join(base, 'none')).ok, false);
  const good = leg(path.join(base, 'good'), { cases: c1(100) });
  assert.equal(verifyArtifacts(good).ok, true);
  const bad = leg(path.join(base, 'bad'), { cases: [...c1(100), { type: 'T', method: 'Broken', noStats: true }] });
  const res = verifyArtifacts(bad);
  assert.equal(res.ok, false);
  assert.equal(res.cases, 2);
  assert.match(res.problems[0], /no statistics for T\.Broken/);
});

test('build-site --out fails closed', () => {
  for (const bad of ['.', '..', 'site', 'docs', 'docs/data', 'src', '_site/../site', 'foo', path.parse(ROOT).root]) {
    assert.throws(() => resolveOut(bad), /refusing/, bad);
  }
  assert.equal(resolveOut('_site'), path.join(ROOT, '_site'));
  assert.ok(resolveOut(path.join(os.tmpdir(), 'cb-site-test')).startsWith(path.resolve(os.tmpdir())));
  assert.throws(() => resolveOut(os.tmpdir()), /refusing/);
});

test('dashboard validation rejects unsafe values', () => {
  assert.equal(M.safeUrl('javascript:alert(1)'), null);
  assert.equal(M.safeUrl('JaVaScRiPt:alert(1)'), null);
  assert.equal(M.safeUrl('data:text/html,x'), null);
  assert.equal(M.safeUrl('//evil.example'), null);
  assert.equal(M.safeUrl('/\\evil.example'), null);
  assert.equal(M.safeUrl('http://example.com'), null);
  assert.equal(M.safeUrl('https://github.com/x'), 'https://github.com/x');
  const idx = M.sanitizeIndex({ runs: [
    { id: 'ok_1', file: 'runs/ok_1.json', timestamp: '2026-01-01T00:00:00Z', sha7: 'abcdef1', counts: { cases: 1 }, commitUrl: 'javascript:alert(1)', runUrl: 'https://github.com/a/b/actions/runs/1' },
    { id: '../x', file: 'runs/../x.json', timestamp: '2026-01-01T00:00:00Z', counts: {} },
    { id: 'ok_2', file: 'https://evil/x.json', timestamp: '2026-01-01T00:00:00Z', counts: {} },
    { id: 'ok_3', file: 'runs/ok_3.json', timestamp: '<img src=x>', counts: {} },
  ], suites: ['Benchmarks.A', '../../x'] });
  assert.deepEqual(idx.runs.map(r => r.id), ['ok_1']);
  assert.equal(idx.runs[0].commitUrl, null);
  assert.deepEqual(idx.suites, ['Benchmarks.A']);
  assert.ok(idx.issues.length >= 4);
  const doc = M.normalize({ fields: ['type', 'method', 'params', 'mean', 'v'], groups: [{ suite: 'Benchmarks.A', os: 'ubuntu', tfm: 'net11.0', rows: [['T', 'M', 'a|b|c', '<b>1</b>', '<script>']] }] });
  const row = doc.groups[0].rows[0];
  assert.equal(row.mean, null);
  assert.equal(row.v, 'X');
  assert.deepEqual(M.splitCaseKey('T|M|a|b|c'), { type: 'T', method: 'M', params: 'a|b|c' });
  assert.equal(M.fmtDate('<img src=x onerror=alert(1)>'), 'n/a');
  assert.equal(M.fmtDate('<img src=x-evil onerror=window.__xss=1>'), 'n/a', 'lenient Date parsing is not trusted');
  const latest = M.normalize({ fields: [], groups: [{ suite: 'Benchmarks.A', os: 'ubuntu', tfm: 'net11.0', timestamp: '<img src=x-evil onerror=window.__xss=1>', rows: [] }] });
  assert.equal(latest.groups[0].timestamp, null);
  assert.equal(latest.issues.length, 1);
});
