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
import { ingest, parseReport, prune, rebuildAll, loadRunFile, migrateLegacy, safeJoin } from '../ingest.mjs';
import { verifyArtifacts } from '../verify-bdn.mjs';
import { resolveOut, buildSite } from '../build-site.mjs';
import { buildCatalog } from '../benchmark-catalog.mjs';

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

/** Every file below dir with its content (to prove that nothing changed). */
function snapDir(dir) {
  const out = {};
  (function walk(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else out[path.relative(dir, p)] = fs.readFileSync(p, 'utf8'); } })(dir);
  return out;
}

const index = data => JSON.parse(fs.readFileSync(path.join(data, 'index.json'), 'utf8'));
const runFile = (data, id) => loadRunFile(path.join(data, 'runs', id + '.json'));
const rowOf = (data, id, suite = 'Benchmarks.A') => runFile(data, id).groups.find(g => g.suite === suite).rows[0];

function checkSite(data) {
  return execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'check-site.mjs'), '--data', data], { encoding: 'utf8' });
}

test('enumerated sorts start new baselines and retain the archived trend', () => {
  const suite = 'Benchmarks.SortArrayByArray';
  const methods = buildCatalog().suites[suite].SortBenchmarks.methods;
  const parent = tmp('sort-history');
  const data = path.join(parent, 'data');
  const variants = ['OrderV1', 'OrderV1Improved', 'OrderV2'];
  const params = 'Size=10000';
  const type = 'SortBenchmarks';
  const legacyMean = 100;
  const firstEnumeratedMean = 400;
  const secondEnumeratedMean = 420;
  const fixture = (name, names, mean, alloc) => newInput(parent, name, [{
    suite, tfm: 'net10.0', job: 'short',
    cases: names.map(method => ({ type, method, params, mean, error: 1, alloc })),
  }]);

  const archived = fixture('archived', variants, legacyMean, 64);
  run(data, archived, { runId: 1, ts: '2026-01-01T00:00:00Z' });

  // Use the methods actually discovered in the checkout, so restoring the old
  // names makes the new measurements compare against the old workload.
  const names = variants.map(name => methods[name + 'Enumerated'] ? name + 'Enumerated' : name);
  const firstInput = fixture('first', names, firstEnumeratedMean, 128);
  const first = run(data, firstInput, { runId: 2, ts: '2026-01-02T00:00:00Z' });
  const firstRows = runFile(data, first.id).groups[0].rows;
  assert.equal(firstRows.length, variants.length);
  for (const row of firstRows) {
    assert.equal(row.v, 'N', row.method + ' must not compare with the deferred workload');
    assert.equal(row.prevMean, null);
  }
  assert.deepEqual(firstRows.map(row => row.method).sort(), variants.map(name => name + 'Enumerated').sort());

  const next = fixture('next', names, secondEnumeratedMean, 128);
  const second = run(data, next, { runId: 3, ts: '2026-01-03T00:00:00Z' });
  const secondRows = runFile(data, second.id).groups[0].rows;
  assert.equal(secondRows.length, variants.length);
  assert.ok(secondRows.every(row => row.prevMean === firstEnumeratedMean));

  const trends = JSON.parse(fs.readFileSync(path.join(data, 'trends', suite + '.json'), 'utf8'));
  const means = method => trends.series[`${type}|${method}|${params}`]['ubuntu|net10.0'].map(point => point[1]);
  for (const name of variants) {
    assert.deepEqual(means(name), [legacyMean]);
    assert.deepEqual(means(name + 'Enumerated'), [firstEnumeratedMean, secondEnumeratedMean]);
  }
});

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

  // Source records are append-only: replaying the same (run id, attempt) with different measurements is refused
  // and nothing (source, derived files) changes.
  const sourceB = fs.readFileSync(path.join(data, 'sources', b.id + '.json'), 'utf8');
  const snapshot = snapDir(data);
  assert.throws(() => run(data, newInput(base, 'b2', [{ cases: c1(198) }]), { runId: 200, attempt: 2, ts: '2026-02-02T05:00:00Z' }),
    /already stored as sources\/.+ with DIFFERENT content.*immutable.*--prune/s);
  assert.equal(fs.readFileSync(path.join(data, 'sources', b.id + '.json'), 'utf8'), sourceB, 'source record untouched');
  assert.deepEqual(snapDir(data), snapshot, 'no file changed');
  assert.equal(index(data).runs.length, 3);
  assert.equal(rowOf(data, c.id).prevMean, 195, 'later run still compared with the original data');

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

test('the revised F09 workload starts a new baseline', async () => {
  const { buildCatalog } = await import('../benchmark-catalog.mjs');
  const base = tmp('f09-workload');
  const data = path.join(base, 'data');
  const suite = 'Benchmarks.QueryBuilder';
  const type = 'QueryBuilderBenchmarks';
  const archived = 'QueryNvcStaticStringBuilder';
  const revised = 'QueryNvcThreadCachedStringBuilder';
  const params = 'QueryCount=1';
  const methods = buildCatalog(undefined, undefined, null).suites[suite][type].methods;
  const active = Object.hasOwn(methods, revised) ? revised : archived;
  const measure = (runId, method, mean) => {
    const input = newInput(base, 'run-' + runId, [{ suite, tfm: 'net10.0',
      cases: [{ type, method, params, mean, alloc: 64, error: 1 }] }]);
    const result = run(data, input, { runId, ts: '2026-03-0' + runId + 'T00:00:00Z' });
    return rowOf(data, result.id, suite);
  };
  measure(1, archived, 100);
  const first = measure(2, active, 400);
  const second = measure(3, active, 420);
  assert.equal(first.v, 'N');
  assert.equal(first.prevMean, null);
  assert.equal(first.method, revised);
  assert.equal(second.prevMean, 400);
  const trend = JSON.parse(fs.readFileSync(path.join(data, 'trends', suite + '.json'), 'utf8'));
  const means = method => trend.series[`${type}|${method}|${params}`]['ubuntu|net10.0'].map(point => point[1]);
  assert.deepEqual(means(archived), [100]);
  assert.deepEqual(means(revised), [400, 420]);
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

test('the revised F10 workload starts a new baseline', async () => {
  const { buildCatalog } = await import('../benchmark-catalog.mjs');
  const base = tmp('f10-workload');
  const data = path.join(base, 'data');
  const suite = 'Benchmarks.Iterators';
  const type = 'IteratorBenchmarks';
  const archived = 'ForArrayPool';
  const revised = 'ForArrayPoolClearOnReturn';
  const params = 'Size=10';
  const methods = buildCatalog(undefined, undefined, null).suites[suite][type].methods;
  const active = Object.hasOwn(methods, revised) ? revised : archived;
  const measure = (runId, method, mean) => {
    const input = newInput(base, 'run-' + runId, [{ suite, tfm: 'net10.0',
      cases: [{ type, method, params, mean, alloc: 64, error: 1 }] }]);
    const result = run(data, input, { runId, ts: '2026-03-0' + runId + 'T00:00:00Z' });
    return rowOf(data, result.id, suite);
  };
  measure(1, archived, 100);
  const first = measure(2, active, 400);
  const second = measure(3, active, 420);
  assert.equal(first.v, 'N');
  assert.equal(first.prevMean, null);
  assert.equal(first.method, revised);
  assert.equal(second.prevMean, 400);
  const trend = JSON.parse(fs.readFileSync(path.join(data, 'trends', suite + '.json'), 'utf8'));
  const means = method => trend.series[`${type}|${method}|${params}`]['ubuntu|net10.0'].map(point => point[1]);
  assert.deepEqual(means(archived), [100]);
  assert.deepEqual(means(revised), [400, 420]);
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

test('replaying an identical (run id, attempt) is a no-op', () => {
  const base = tmp('replay'); const data = path.join(base, 'data');
  const plan = { suites: ['Benchmarks.A'], tfms: ['net11.0'], oses: ['ubuntu'], job: 'short' };
  const a = run(data, newInput(base, 'a', [{ cases: c1(100) }]), { runId: 7, ts: '2026-07-10T00:00:00Z', plan });
  const before = snapDir(data);
  // same artifacts, downloaded again (e.g. the commit job re-ingesting on a new branch tip)
  const again = run(data, newInput(base, 'a-again', [{ cases: c1(100) }]), { runId: 7, ts: '2026-07-10T00:00:00Z', plan });
  assert.equal(again.id, a.id);
  assert.equal(again.replay, true);
  assert.deepEqual(snapDir(data), before, 'no file changed');
  assert.equal(index(data).runs.length, 1);
  assert.match(checkSite(data), /site and data OK/);
});

test('derived files are regenerated, source records never rewritten; legacy data is migrated', () => {
  const base = tmp('derived'); const data = path.join(base, 'data');
  const a = run(data, newInput(base, 'a', [{ cases: c1(100) }]), { runId: 1, ts: '2026-08-01T00:00:00Z' });
  const srcA = fs.readFileSync(path.join(data, 'sources', a.id + '.json'), 'utf8');
  const src = JSON.parse(srcA);
  assert.equal(src.prevRuns, undefined, 'no comparison data in the source record');
  assert.equal(src.superseded, undefined);
  assert.deepEqual(src.fields, ['type', 'method', 'params', 'mean', 'error', 'stddev', 'median', 'alloc', 'gen0', 'gen1', 'gen2']);
  const runA = fs.readFileSync(path.join(data, 'runs', a.id + '.json'), 'utf8');
  // a newer attempt supersedes run 1: the derived file changes, the source record does not
  const a2 = run(data, newInput(base, 'a2', [{ cases: c1(90) }]), { runId: 1, attempt: 2, ts: '2026-08-01T00:00:00Z' });
  assert.equal(fs.readFileSync(path.join(data, 'sources', a.id + '.json'), 'utf8'), srcA);
  assert.notEqual(fs.readFileSync(path.join(data, 'runs', a.id + '.json'), 'utf8'), runA);
  assert.equal(runFile(data, a.id).superseded, a2.id);
  // a derived file without a source is refused (never silently deleted) until it is migrated
  const legacy = path.join(base, 'legacy'); fs.mkdirSync(path.join(legacy, 'runs'), { recursive: true });
  fs.copyFileSync(path.join(data, 'runs', a2.id + '.json'), path.join(legacy, 'runs', a2.id + '.json'));
  assert.throws(() => rebuildAll(legacy), /without a source record.*--migrate-legacy/);
  const m = migrateLegacy(legacy, { now: '2026-01-01T00:00:00.000Z' });
  assert.deepEqual(m.migrated, [a2.id]);
  assert.equal(fs.readFileSync(path.join(legacy, 'sources', a2.id + '.json'), 'utf8'), fs.readFileSync(path.join(data, 'sources', a2.id + '.json'), 'utf8'));
  assert.match(checkSite(legacy), /site and data OK/);
  // check-site detects a source record that disagrees with its derived run file
  const f = path.join(data, 'sources', a2.id + '.json');
  fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(',90,', ',91,'));
  assert.throws(() => checkSite(data), /does not match its source record/);
});

test('leg identity comes from the artifact name and the plan; bad manifests become failed legs', () => {
  const base = tmp('identity'); const data = path.join(base, 'data');
  const input = newInput(base, 'in', [
    { suite: 'Benchmarks.A', tfm: 'net10.0', cases: c1(100) },
    { suite: 'Benchmarks.A', tfm: 'net11.0', cases: c1(100) },
    { suite: 'Benchmarks.B', tfm: 'net10.0', cases: c1(100) },
    { suite: 'Benchmarks.B', tfm: 'net11.0', cases: c1(100) },
    { suite: 'Benchmarks.C', tfm: 'net11.0', cases: c1(100) }, // not planned
  ]);
  // malformed manifest (not JSON)
  fs.writeFileSync(path.join(input, 'bdn-ubuntu-net11.0-Benchmarks.A', 'manifest.json'), '{ not json');
  // manifest that claims another identity (its suite would otherwise become a path)
  fs.writeFileSync(path.join(input, 'bdn-ubuntu-net10.0-Benchmarks.B', 'manifest.json'),
    JSON.stringify({ suite: '../../evil', os: 'ubuntu', tfm: 'net10.0', job: 'short', status: { build: 'success', bench: 'success', verify: 'success' } }));
  // manifest with a job other than the planned one
  fs.writeFileSync(path.join(input, 'bdn-ubuntu-net11.0-Benchmarks.B', 'manifest.json'),
    JSON.stringify({ suite: 'Benchmarks.B', os: 'ubuntu', tfm: 'net11.0', job: 'medium', status: { build: 'success', bench: 'success', verify: 'success' } }));
  // unparsable / unsafe directory names and stray files
  fs.mkdirSync(path.join(input, 'bdn-ubuntu-net11.0-Bench..marks'), { recursive: true });
  fs.mkdirSync(path.join(input, 'bdn-ubuntu-net11.0-Bench$x'), { recursive: true });
  fs.mkdirSync(path.join(input, 'something-else'), { recursive: true });
  const plan = { suites: ['Benchmarks.A', 'Benchmarks.B'], tfms: ['net10.0', 'net11.0'], oses: ['ubuntu'], job: 'short' };
  const res = run(data, input, { runId: 20, ts: '2026-09-01T00:00:00Z', plan });
  assert.equal(res.counts.legs, 4, 'only planned legs are stored');
  assert.deepEqual(res.rejected.map(r => r.name).sort(), ['bdn-ubuntu-net11.0-Bench$x', 'bdn-ubuntu-net11.0-Bench..marks', 'bdn-ubuntu-net11.0-Benchmarks.C', 'something-else']);
  assert.match(res.rejected.find(r => r.name.endsWith('Benchmarks.C')).reason, /not in the planned matrix/);
  const r = runFile(data, res.id);
  const inv = r.failures.filter(f => f.stage === 'invalid-manifest').map(f => f.suite + '/' + f.tfm).sort();
  assert.deepEqual(inv, ['Benchmarks.A/net11.0', 'Benchmarks.B/net10.0', 'Benchmarks.B/net11.0']);
  assert.match(r.failures.find(f => f.suite === 'Benchmarks.B' && f.tfm === 'net10.0').message, /suite "\.\.\/\.\.\/evil" does not match/);
  for (const g of r.groups) if (!(g.suite === 'Benchmarks.A' && g.tfm === 'net10.0')) { assert.equal(g.status, 'failed'); assert.equal(g.rows.length, 0, 'reports of an untrusted leg are ignored'); }
  assert.deepEqual(r.groups.map(g => g.suite).sort(), ['Benchmarks.A', 'Benchmarks.A', 'Benchmarks.B', 'Benchmarks.B']);
  assert.ok(!fs.existsSync(path.join(base, 'evil.json')) && !fs.existsSync(path.join(data, 'trends', 'Benchmarks.C.json')));
  assert.deepEqual(fs.readdirSync(path.join(data, 'trends')).sort(), ['Benchmarks.A.json', 'Benchmarks.B.json']);
  assert.match(checkSite(data), /site and data OK/);

  // without a plan, a leg still needs a valid artifact name; a manifest missing entirely is a failed leg
  const in2 = path.join(base, 'in2'); fs.mkdirSync(path.join(in2, 'bdn-macos-net10.0-Benchmarks.D', 'results'), { recursive: true });
  const r2 = run(data, in2, { runId: 21, ts: '2026-09-02T00:00:00Z' });
  const f2 = runFile(data, r2.id).failures;
  assert.deepEqual(f2.map(f => [f.suite, f.os, f.tfm, f.stage]), [['Benchmarks.D', 'macos', 'net10.0', 'invalid-manifest']]);
  assert.match(f2[0].message, /manifest\.json is missing/);
});

test('output paths are constrained to the data directory', () => {
  const base = tmp('paths'); const data = path.join(base, 'data');
  const empty = path.join(base, 'empty'); fs.mkdirSync(empty);
  for (const suite of ['../evil', 'Benchmarks/../../evil', 'Benchmarks.A\\..\\x', '.hidden', 'a..b', 'C:x']) {
    assert.throws(() => run(data, empty, { runId: 30, ts: '2026-10-01T00:00:00Z', plan: { suites: [suite], tfms: ['net11.0'], oses: ['ubuntu'], job: 'short' } }), /invalid leg identity/, suite);
  }
  assert.throws(() => run(data, empty, { runId: 30, ts: '2026-10-01T00:00:00Z', plan: { suites: ['Benchmarks.A'], tfms: ['../x'], oses: ['ubuntu'], job: 'short' } }), /invalid leg identity/);
  assert.throws(() => run(data, empty, { runId: 30, ts: '2026-10-01T00:00:00Z', plan: { suites: ['Benchmarks.A'], tfms: ['net11.0'], oses: ['../ubuntu'], job: 'short' } }), /invalid leg identity/);
  // a hand-made source record with an unsafe suite is refused before anything is written
  const ok = run(data, newInput(base, 'ok', [{ cases: c1(100) }]), { runId: 31, ts: '2026-10-02T00:00:00Z' });
  const bad = JSON.parse(fs.readFileSync(path.join(data, 'sources', ok.id + '.json'), 'utf8'));
  bad.id = '20261003T000000Z_bad0000'; bad.groups[0].suite = '../../evil';
  fs.writeFileSync(path.join(data, 'sources', bad.id + '.json'), JSON.stringify(bad));
  assert.throws(() => rebuildAll(data), /invalid leg identity/);
  assert.ok(!fs.existsSync(path.join(base, 'evil.json')));
  assert.equal(safeJoin(data, 'trends', 'Benchmarks.A.json'), path.join(path.resolve(data), 'trends', 'Benchmarks.A.json'));
  for (const p of ['..', '../x', path.parse(data).root]) assert.throws(() => safeJoin(data, p), /outside/, p);
  assert.throws(() => safeJoin(data, ''), /outside/);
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
  const realRoot = fs.realpathSync.native(ROOT);
  const realTmp = fs.realpathSync.native(os.tmpdir());
  assert.equal(resolveOut('_site'), path.join(realRoot, '_site'));
  assert.equal(resolveOut(path.join(os.tmpdir(), 'cb-site-test')), path.join(realTmp, 'cb-site-test'));
  assert.throws(() => resolveOut(os.tmpdir()), /refusing/);
  assert.throws(() => resolveOut(path.join(os.tmpdir(), '..')), /refusing/);
});

test('build-site --out refuses symbolic links and junctions below the temp directory', () => {
  const base = tmp('junction');
  const type = process.platform === 'win32' ? 'junction' : 'dir';
  // a junction under temp pointing at the repository root: lexically "under temp", canonically <repo>/_x
  const toRepo = path.join(base, 'to-repo');
  fs.symlinkSync(ROOT, toRepo, type);
  assert.throws(() => resolveOut(path.join(toRepo, '_x')), /symbolic link or junction/);
  assert.throws(() => resolveOut(path.join(toRepo, 'site')), /refusing/);
  // a junction under temp pointing at another temp directory: still refused (no link below the base)
  const other = tmp('junction-target');
  const toTmp = path.join(base, 'to-tmp');
  fs.symlinkSync(other, toTmp, type);
  assert.throws(() => resolveOut(path.join(toTmp, 'out')), /symbolic link or junction/);
  assert.throws(() => resolveOut(toTmp), /symbolic link or junction/);
  // a link that is the output directory itself, or a deeper ancestor, is refused too
  fs.mkdirSync(path.join(base, 'real', 'deep'), { recursive: true });
  const mid = path.join(base, 'mid'); fs.symlinkSync(path.join(base, 'real'), mid, type);
  assert.throws(() => resolveOut(path.join(mid, 'deep', 'out')), /symbolic link or junction/);
  // a plain directory next to them is accepted
  assert.equal(resolveOut(path.join(base, 'plain', 'out')), path.join(fs.realpathSync.native(base), 'plain', 'out'));
});

/** A temporary copy of the source trees: <base>/src/site (copy of site/) and <base>/src/data (a small store). */
function siteSources(name) {
  const base = tmp(name);
  const siteDir = path.join(base, 'src', 'site'), dataDir = path.join(base, 'src', 'data');
  fs.cpSync(path.join(ROOT, 'site'), siteDir, { recursive: true });
  fs.mkdirSync(path.join(dataDir, 'sources'), { recursive: true });
  fs.mkdirSync(path.join(dataDir, 'runs'), { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'index.json'), '{"runs":[]}\n');
  fs.writeFileSync(path.join(dataDir, 'runs', 'r1.json'), '{}\n');
  fs.writeFileSync(path.join(dataDir, 'sources', 'r1.json'), '{}\n');
  fs.writeFileSync(path.join(dataDir, 'README.md'), '# data\n');
  // something outside both trees that a link could point at
  const outside = path.join(base, 'outside'); fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, 'victim.txt'), 'precious');
  const out = resolveOut(path.join(base, 'out'));
  fs.mkdirSync(out); fs.writeFileSync(path.join(out, 'sentinel'), 'old build');
  return { base, siteDir, dataDir, outside, out };
}

test('build-site assembles plain copies of site/ and docs/data and verifies them', () => {
  const s = siteSources('build');
  const res = buildSite({ out: s.out, siteDir: s.siteDir, dataDir: s.dataDir });
  assert.equal(fs.readFileSync(path.join(s.out, '.nojekyll'), 'utf8'), '');
  assert.equal(fs.readFileSync(path.join(s.out, 'index.html'), 'utf8'), fs.readFileSync(path.join(s.siteDir, 'index.html'), 'utf8'));
  assert.ok(fs.existsSync(path.join(s.out, 'data', 'index.json')) && fs.existsSync(path.join(s.out, 'data', 'runs', 'r1.json')));
  assert.ok(!fs.existsSync(path.join(s.out, 'data', 'sources')), 'source records are not published');
  assert.ok(!fs.existsSync(path.join(s.out, 'data', 'README.md')), 'markdown is not published');
  assert.ok(!fs.existsSync(path.join(s.out, 'sentinel')), 'the previous build is replaced');
  assert.ok(res.files > 3);
});

test('build-site refuses symbolic links and junctions anywhere in the source trees, before touching <out>', () => {
  const dirType = process.platform === 'win32' ? 'junction' : 'dir';
  const refused = (s, re) => {
    assert.throws(() => buildSite({ out: s.out, siteDir: s.siteDir, dataDir: s.dataDir }), re);
    assert.equal(fs.readFileSync(path.join(s.out, 'sentinel'), 'utf8'), 'old build', '<out> untouched');
    assert.ok(!fs.existsSync(path.join(s.out, '.nojekyll')));
    assert.deepEqual(fs.readdirSync(s.outside).sort(), ['victim.txt']);
    assert.equal(fs.readFileSync(path.join(s.outside, 'victim.txt'), 'utf8'), 'precious');
  };
  // a directory link inside site/ and inside docs/data
  let s = siteSources('link-site-dir');
  fs.symlinkSync(s.outside, path.join(s.siteDir, 'js', 'linked'), dirType);
  refused(s, /site\/js\/linked is a symbolic link or junction/);
  s = siteSources('link-data-dir');
  fs.symlinkSync(s.outside, path.join(s.dataDir, 'runs', 'linked'), dirType);
  refused(s, /docs\/data\/runs\/linked is a symbolic link or junction/);
  // links in the parts that are not published (sources/) are refused as well
  s = siteSources('link-data-sources');
  fs.symlinkSync(s.outside, path.join(s.dataDir, 'sources', 'linked'), dirType);
  refused(s, /symbolic link or junction/);
  // a link named .nojekyll (the marker the build creates) and links as the tree roots
  s = siteSources('link-nojekyll-dir');
  fs.symlinkSync(s.outside, path.join(s.siteDir, '.nojekyll'), dirType);
  refused(s, /site\/\.nojekyll is a symbolic link or junction/);
  s = siteSources('link-root');
  const realSite = s.siteDir + '-real'; fs.renameSync(s.siteDir, realSite); fs.symlinkSync(realSite, s.siteDir, dirType);
  refused(s, /refusing source tree site: it is a symbolic link or junction/);
  // a plain .nojekyll file in site/ is refused too (the marker is always generated)
  s = siteSources('plain-nojekyll');
  fs.writeFileSync(path.join(s.siteDir, '.nojekyll'), '');
  refused(s, /must not contain \.nojekyll/);
});

test('build-site refuses symbolic links to files (incl. one named .nojekyll)', (t) => {
  const probe = tmp('file-link-probe');
  try { fs.writeFileSync(path.join(probe, 'f'), ''); fs.symlinkSync(path.join(probe, 'f'), path.join(probe, 'l'), 'file'); }
  catch (e) { if (e.code === 'EPERM') { t.skip('creating file symbolic links needs a privilege on this host'); return; } throw e; }
  for (const [where, rel] of [['site', '.nojekyll'], ['site', path.join('js', 'evil.js')], ['data', path.join('runs', 'evil.json')]]) {
    const s = siteSources('file-link');
    fs.symlinkSync(path.join(s.outside, 'victim.txt'), path.join(where === 'site' ? s.siteDir : s.dataDir, rel), 'file');
    assert.throws(() => buildSite({ out: s.out, siteDir: s.siteDir, dataDir: s.dataDir }), /is a symbolic link or junction/, rel);
    assert.equal(fs.readFileSync(path.join(s.outside, 'victim.txt'), 'utf8'), 'precious', 'link target not truncated');
    assert.equal(fs.readFileSync(path.join(s.out, 'sentinel'), 'utf8'), 'old build');
  }
});

/** Writes a leg directory with an arbitrary manifest status object (no defaults). */
function rawLeg(inputDir, status, cases = c1(100)) {
  const dir = path.join(inputDir, 'bdn-ubuntu-net11.0-Benchmarks.A');
  fs.mkdirSync(path.join(dir, 'results'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ suite: 'Benchmarks.A', os: 'ubuntu', tfm: 'net11.0', job: 'short', status }));
  if (cases) fs.writeFileSync(path.join(dir, 'results', 'Benchmarks.A.X-report-full-compressed.json'), JSON.stringify(report(cases)));
  return inputDir;
}

test('all three CI outcomes are required; a leg is ok only when all of them succeeded', () => {
  const base = tmp('status'); const data = path.join(base, 'data');
  const failureOf = (res) => runFile(data, res.id).failures[0];
  let n = 0;
  const ingestStatus = (status, cases) => run(data, rawLeg(path.join(base, 'in' + (++n)), status, cases), { runId: 500 + n, ts: '2026-11-0' + Math.min(n, 9) + 'T00:00:00Z' });
  for (const st of [{}, { build: 'success', bench: 'success' }, { build: 'success', verify: 'success' }, { bench: 'success', verify: 'success' },
    { build: 'success', bench: 'success', verify: '' }, { build: 'success', bench: 'done', verify: 'success' }]) {
    const res = ingestStatus(st);
    const g = runFile(data, res.id).groups[0];
    assert.equal(g.status, 'failed', JSON.stringify(st));
    assert.equal(g.rows.length, 0, 'reports of a leg with an incomplete manifest are ignored');
    assert.equal(failureOf(res).stage, 'invalid-manifest');
    assert.match(failureOf(res).message, /status\.(build|bench|verify) (is missing|"done" is invalid)/);
  }
  fs.rmSync(data, { recursive: true, force: true });
  n = 0;
  const ok = ingestStatus({ build: 'success', bench: 'success', verify: 'success' }, c1(100));
  assert.equal(runFile(data, ok.id).groups[0].status, 'ok');
  assert.equal(runFile(data, ok.id).failures.length, 0);
  // cancelled / skipped benchmark step with rows: failed, rows stored but never a baseline / latest / trend
  for (const bench of ['cancelled', 'skipped']) {
    const res = ingestStatus({ build: 'success', bench, verify: 'skipped' }, c1(500));
    const r = runFile(data, res.id);
    assert.equal(r.groups[0].status, 'failed', bench);
    assert.equal(r.groups[0].rows[0].mean, 500, 'measurements are stored');
    assert.equal(failureOf(res).stage, 'benchmark');
    assert.match(failureOf(res).message, new RegExp('Benchmark run ' + bench + '.*not used as a baseline'));
    const latest = JSON.parse(fs.readFileSync(path.join(data, 'latest.json'), 'utf8'));
    assert.equal(latest.groups[0].run, ok.id, 'a failed leg never becomes the latest result');
  }
  const after = ingestStatus({ build: 'success', bench: 'success', verify: 'success' }, c1(102));
  assert.deepEqual(runFile(data, after.id).prevRuns, [ok.id], 'compared with the last trusted run');
  assert.equal(rowOf(data, after.id).prevMean, 100);
  assert.equal(rowOf(data, after.id).v, 'U');
  const trend = JSON.parse(fs.readFileSync(path.join(data, 'trends', 'Benchmarks.A.json'), 'utf8'));
  assert.deepEqual(trend.runs.map(x => x.id), [ok.id, after.id], 'failed legs are not in the trend');
  // build not successful with rows: failed (stage build)
  const b = ingestStatus({ build: 'failure', bench: 'success', verify: 'success' }, c1(100));
  assert.equal(runFile(data, b.id).groups[0].status, 'failed');
  assert.equal(failureOf(b).stage, 'build');
  // benchmark step failure with measurements: partial; verification not successful: partial (stage verify)
  const p = ingestStatus({ build: 'success', bench: 'failure', verify: 'success' }, c1(100));
  assert.equal(runFile(data, p.id).groups[0].status, 'partial');
  assert.equal(failureOf(p).stage, 'benchmark');
  for (const verify of ['failure', 'skipped', 'cancelled']) {
    const v = ingestStatus({ build: 'success', bench: 'success', verify }, c1(100));
    assert.equal(runFile(data, v.id).groups[0].status, 'partial', verify);
    assert.equal(failureOf(v).stage, 'verify');
  }
  assert.match(checkSite(data), /site and data OK/);
});

test('timestamps in index.json / latest.json only change with their content', () => {
  const base = tmp('stamps'); const data = path.join(base, 'data');
  const input = newInput(base, 'a', [{ cases: c1(100) }]);
  const at = (now, inp = input, runId = 9) => ingest({ input: inp, data, job: 'short', sha: SHA(runId), timestamp: '2026-11-10T00:00:00Z', 'run-id': String(runId), 'run-attempt': '1', env: {}, quiet: true, now });
  at('2026-11-10T01:00:00.000Z');
  assert.equal(index(data).updated, '2026-11-10T01:00:00.000Z');
  const before = snapDir(data);
  rebuildAll(data, { now: '2026-11-11T00:00:00.000Z' });
  assert.deepEqual(snapDir(data), before, 'a rebuild with another clock is byte-identical');
  const again = at('2026-11-12T00:00:00.000Z', newInput(base, 'a-again', [{ cases: c1(100) }]));
  assert.equal(again.replay, true);
  assert.deepEqual(snapDir(data), before, 'an identical replay with another clock is byte-identical');
  // new content -> new timestamps
  at('2026-11-13T00:00:00.000Z', newInput(base, 'b', [{ cases: c1(120) }]), 10);
  assert.equal(index(data).updated, '2026-11-13T00:00:00.000Z');
  assert.equal(JSON.parse(fs.readFileSync(path.join(data, 'latest.json'), 'utf8')).generated, '2026-11-13T00:00:00.000Z');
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
  // a data-supplied "_normalized" flag does not skip validation
  const forged = M.normalize({ _normalized: true, fields: ['type', 'method', 'params', 'mean', 'v'], groups: [{ suite: '../x', os: 'ubuntu', tfm: 'net11.0', rows: [] }, { suite: 'Benchmarks.A', os: 'ubuntu', tfm: 'net11.0', rows: [['T', 'M', '', '<b>', 'Z']] }] });
  assert.equal(forged.groups.length, 1);
  assert.equal(forged.groups[0].rows[0].mean, null);
  assert.equal(forged.groups[0].rows[0].v, 'X');
  assert.equal(M.normalize(forged), forged, 'normalizing twice is idempotent');
});
