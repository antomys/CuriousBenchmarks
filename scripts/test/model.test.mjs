// Tests for the dashboard's pure data helpers (site/js/model.js).
// Run: node --test scripts/test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const M = createRequire(import.meta.url)(path.join(ROOT, 'site', 'js', 'model.js'));
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, a + ' != ' + b);

test('ratioSummary: geomean over positive pairs only, zero transitions counted separately', () => {
  // [value (.NET 11), reference (.NET 10)]
  const s = M.ratioSummary([[50, 100], [200, 100], [0, 64], [0, 128], [32, 0], [0, 0], [null, 10], [10, undefined], [-1, 5]]);
  assert.equal(s.compared, 6);
  assert.equal(s.positive, 2);
  close(s.geomean, 1); // sqrt(0.5 * 2)
  assert.equal(s.eliminated, 2, '.NET 11 removed the allocation');
  assert.equal(s.introduced, 1, '.NET 11 started to allocate');
  assert.equal(s.zeroBoth, 1);
  // the old behaviour (dropping ratio 0) would have reported 1.00x for this mix; eliminations are now visible
  assert.deepEqual(M.ratioNotes(s, 'alloc'), ['eliminated allocations: 2', 'new allocations: 1', 'allocation-free on both: 1']);
  assert.deepEqual(M.ratioNotes(s, 'mean'), ['zero on the new side: 2', 'zero on the reference side: 1', 'zero on both: 1']);
  const onlyEliminated = M.ratioSummary([[0, 64], [0, 8]]);
  assert.equal(onlyEliminated.geomean, null);
  assert.equal(onlyEliminated.eliminated, 2);
  assert.deepEqual(M.ratioSummary([]), { compared: 0, positive: 0, geomean: null, eliminated: 0, introduced: 0, zeroBoth: 0 });
  close(M.ratioSummary([[1, 4], [1, 1], [16, 4]]).geomean, 1); // (0.25 * 1 * 4)^(1/3)
});

test('fmtRatio renders 0 as eliminated, never n/a', () => {
  assert.equal(M.fmtRatio(0), '0 (eliminated)');
  assert.equal(M.fmtRatio(0.5), '0.50\u00D7');
  assert.equal(M.fmtRatio(1.234), '1.23\u00D7');
  assert.equal(M.fmtRatio(null), 'n/a');
  assert.equal(M.fmtRatio(-1), 'n/a');
  assert.equal(M.fmtRatio(M.ratio(0, 64)), '0 (eliminated)');
  assert.equal(M.fmtRatio(M.ratio(64, 0)), 'n/a');
});

test('ratio wording and tone are metric specific', () => {
  assert.deepEqual(M.ratioWords('alloc'), { better: 'less memory', worse: 'more memory', same: 'similar memory' });
  assert.deepEqual(M.ratioWords('mean'), { better: 'faster', worse: 'slower', same: 'similar' });
  assert.equal(M.ratioTone(0), 'good');
  assert.equal(M.ratioTone(0.9), 'good');
  assert.equal(M.ratioTone(1), 'neutral');
  assert.equal(M.ratioTone(1.2), 'bad');
  assert.equal(M.ratioTone(null), null);
});

test('fmtChangePct names allocation eliminations and new allocations', () => {
  assert.equal(M.fmtChangePct(0, 64, 'alloc'), '\u2212100% (eliminated)');
  assert.equal(M.fmtChangePct(64, 0, 'alloc'), 'new allocation');
  assert.equal(M.fmtChangePct(0, 0, 'alloc'), '\u00B10.0%');
  assert.equal(M.fmtChangePct(120, 100, 'alloc'), '+20.0%');
  assert.equal(M.fmtChangePct(80, 100, 'mean'), '\u221220.0%');
  assert.equal(M.fmtChangePct(5, 0, 'mean'), 'n/a');
  assert.equal(M.fmtChangePct(null, 5, 'alloc'), 'n/a');
});

test('geomean ignores non-positive values (documented: positive pairs only)', () => {
  close(M.geomean([1, 4, 0, null, -2]), 2);
  assert.equal(M.geomean([0, 0]), null);
});

test('humanize and paramsLabel turn identifiers into readable labels', () => {
  assert.equal(M.humanize('CollectionCountExists'), 'Collection count exists');
  assert.equal(M.humanize('DefaultToString'), 'Default ToString');
  assert.equal(M.humanize('SystemTextJsonSrcGenString'), 'System.Text.Json source-gen string');
  assert.equal(M.humanize('LinqList'), 'LINQ list');
  assert.equal(M.humanize('HTTPClientGet'), 'HTTP client get');
  assert.equal(M.humanize('snake_case_name'), 'Snake case name');
  assert.equal(M.humanize(''), '');
  assert.equal(M.paramsLabel('Size=10000'), 'Size 10,000');
  assert.equal(M.paramsLabel('CollectionSize=100, IsStack=True'), 'Collection size 100 \u00B7 Is stack true');
  assert.equal(M.paramsLabel(''), '');
  const r = { suite: 'Benchmarks.CollectionSize', type: 'AnyLengthBenchmarks', method: 'CollectionCountExists', params: 'Size=10000' };
  assert.deepEqual(M.benchLabel(r, null), { title: 'Collection count exists', type: 'Collection count exists', op: '', params: 'Size 10,000', id: 'AnyLengthBenchmarks.CollectionCountExists', raw: 'AnyLengthBenchmarks.CollectionCountExists (Size=10000)' });
  assert.equal(M.shortLabel(r, null), 'Collection count exists \u00B7 Size 10,000');
});

test('paramsLabel splits BenchmarkDotNet "&" parameters and applies curated names', () => {
  assert.equal(M.paramsLabel('IsStack=False&Values=10'), 'Is stack false \u00B7 Values 10');
  const o = { IsStack: { label: 'String length', values: { False: '5-20 chars' } }, Values: { label: 'Pairs', values: {} } };
  assert.equal(M.paramsLabel('IsStack=False&Values=1000', o), 'String length 5-20 chars \u00B7 Pairs 1,000');
  assert.ok(M.compareParams('Size=10', 'Size=100') < 0);
  assert.ok(M.compareParams('IsStack=False&Values=1000', 'IsStack=True&Values=10') < 0);
  assert.equal(M.fmtPct(12.34), '+12.3%');
  assert.equal(M.fmtPct(13726), '138\u00D7 higher');
  assert.equal(M.fmtPct(-100), '\u2212100%');
});

test('compareMatrix groups cases by curated op and parameters, rows in curated order, one cell per OS and .NET', () => {
  const catalog = M.sanitizeCatalog({ suites: { 'Benchmarks.C': { AnyLengthBenchmarks: { title: 'Is it empty?', compare: 'Collection', params: { Size: { label: 'Items' } }, methods: {
    ArrayAny: { title: 'T[] \u00B7 Any()', type: 'T[]', op: 'Any()' },
    ListAny: { title: 'List<T> \u00B7 Any()', type: 'List<T>', op: 'Any()' },
    ArrayCount: { title: 'T[] \u00B7 Count', type: 'T[]', op: 'Count' } } } } } });
  const row = (method, params, mean) => ({ type: 'AnyLengthBenchmarks', method, params, mean, suite: 'Benchmarks.C' });
  const groups = [
    { suite: 'Benchmarks.C', os: 'ubuntu', tfm: 'net10.0', rows: [row('ListAny', 'Size=100', 2), row('ArrayAny', 'Size=100', 1), row('ArrayCount', 'Size=10', 3), row('ArrayAny', 'Size=10', 4)] },
    { suite: 'Benchmarks.C', os: 'macos', tfm: 'net11.0', rows: [row('ArrayAny', 'Size=10', 5)] }
  ];
  const mx = M.compareMatrix(groups, 'Benchmarks.C', catalog);
  assert.equal(mx.length, 1);
  assert.equal(mx[0].info.title, 'Is it empty?');
  assert.deepEqual(mx[0].sets.map(s => s.op + '|' + s.params), ['Any()|Size=10', 'Any()|Size=100', 'Count|Size=10']);
  assert.deepEqual(mx[0].sets[1].rows.map(r => r.label.type), ['T[]', 'List<T>']);
  assert.deepEqual(Object.keys(mx[0].sets[0].rows[0].cells).sort(), ['macos|net11.0', 'ubuntu|net10.0']);
  assert.equal(mx[0].sets[0].compare, 'Collection');
  assert.equal(M.paramsLabel('Size=100', mx[0].info.params), 'Items 100');
});

test('sanitizeCatalog rejects unsafe paths and names; catalogEntry handles generic and nested types', () => {
  const raw = { ref: 'master', suites: {
    'Benchmarks.X': { 'Foo': { sourcePath: '../../etc/passwd.cs', line: 3, methods: {
      Bar: { title: 'Bar', code: 'x', sourcePath: 'src/main/Benchmarks.X/Foo.cs', line: 12, serviceName: 'S.T', serviceSourcePath: 'https://evil.example/a.cs', serviceLine: -1 },
      'bad name': { title: 'x' } } } },
    '../evil': {} } };
  const c = M.sanitizeCatalog(raw);
  assert.equal(c.suites['Benchmarks.X'].Foo.sourcePath, null);
  const e = c.suites['Benchmarks.X'].Foo.methods.Bar;
  assert.equal(e.sourcePath, 'src/main/Benchmarks.X/Foo.cs');
  assert.equal(e.serviceSourcePath, null);
  assert.equal(e.serviceLine, null);
  assert.ok(!c.suites['../evil'] && !c.suites['Benchmarks.X'].Foo.methods['bad name']);
  assert.equal(c.issues.length, 2);
  assert.ok(M.catalogEntry(c, 'Benchmarks.X', 'Foo<Int32>', 'Bar'));
  assert.ok(M.catalogEntry(c, 'Benchmarks.X', 'Outer.Foo', 'Bar'));
  assert.equal(M.catalogEntry(c, 'Benchmarks.X', 'Foo', 'Missing'), null);
  assert.equal(M.catalogEntry(null, 'Benchmarks.X', 'Foo', 'Bar'), null);
  assert.deepEqual(M.sanitizeCatalog(null).suites, {});
});

test('Platforms excludes the three archived sort IDs on both axes and preserves source rows', () => {
  const suite = 'Benchmarks.SortArrayByArray';
  const params = 'Size=10';
  const methods = ['OrderV1', 'OrderV1Improved', 'OrderV2', 'OrderV2Enumerated', 'OrderV3', 'OrderV4'];
  const rows = methods.map(method => ({ type: 'SortBenchmarks', method, params }));
  const foreign = { type: 'OtherSort', method: 'OrderV1', params };
  const groups = [
    { suite, os: 'ubuntu', tfm: 'net10.0', rows },
    { suite, os: 'ubuntu', tfm: 'net11.0', rows },
    { suite, os: 'windows', tfm: 'net11.0', rows: [...rows, foreign] },
    { suite: 'Benchmarks.Other', os: 'ubuntu', tfm: 'net10.0', rows }
  ];
  const active = M.platformGroups(groups);
  const tfm = M.pairAcross(active, suite, 'tfm', 'ubuntu');
  const os = M.pairAcross(active, suite, 'os', 'net11.0');
  assert.deepEqual(tfm.map(row => row.method), methods.slice(3));
  assert.deepEqual(os.map(row => row.method), [...methods.slice(3), 'OrderV1']);
  assert.equal(os[3].type, foreign.type);
  assert.equal(active[3], groups[3]);
  assert.equal(M.pairAcross(groups, suite, 'tfm', 'ubuntu').length, methods.length);
});

test('Platforms ignores archive-only legs when choosing a reference and checking coverage', () => {
  const suite = 'Benchmarks.SortArrayByArray';
  const tfm = 'net11.0';
  const timestamp = '2026-01-01T00:00:00Z';
  const group = (os, fields) => ({ suite, tfm, os, timestamp, sha: 'a', job: 'short', ...fields });
  const row = method => ({ type: 'SortBenchmarks', method, params: 'Size=10' });
  const ubuntu = group('ubuntu', { rows: [row('OrderV3')] });
  const windows = group('windows', { rows: [row('OrderV3')] });
  const archived = group('macos', { rows: [row('OrderV2')], status: 'partial' });
  const later = { ...archived, sha: 'b', timestamp: '2026-01-02T00:00:00Z' };
  for (const macos of [archived, later]) {
    const active = M.platformGroups([ubuntu, windows, macos]);
    const comparable = M.comparableGroups(active, suite, 'os', tfm);
    assert.equal(comparable.ref, ubuntu);
    assert.deepEqual(comparable.fresh, [ubuntu, windows]);
    assert.deepEqual(comparable.stale, []);
    assert.equal(macos.rows.length, 1, 'source group remains available');
  }
  const empty = group('macos', { rows: [], status: 'failed' });
  assert.deepEqual(M.platformGroups([ubuntu, empty]), [ubuntu, empty]);
});

test('columnUnit picks one unit per column; seriesChange compares first and latest values', () => {
  const u = M.columnUnit([1200, 3000, 900], 'mean');
  assert.equal(u.unit, '\u00B5s');
  assert.equal(u.fmt(1200), '1.2');
  assert.equal(u.fmt(null), 'n/a');
  assert.equal(M.columnUnit([2048, 4096], 'alloc').unit, 'KB');
  assert.equal(M.columnUnit([], 'mean').unit, 'ns');
  const ch = M.seriesChange([null, 10, 12, null, 8]);
  assert.equal(ch.first, 10); assert.equal(ch.last, 8); assert.equal(ch.points, 3);
  close(ch.pct, -20);
  assert.equal(M.seriesChange([null, 5]).pct, null);
  assert.equal(M.seriesChange([]).points, 0);
});

test('trendData gives short date ticks and full tooltip titles', () => {
  const t = M.sanitizeTrend({ runs: [
    { id: 'a', timestamp: '2026-11-27T18:00:00Z', sha7: 'abc1234' },
    { id: 'b', timestamp: '2026-11-28T09:00:00Z', sha7: 'def5678', sample: true },
    { id: 'c', timestamp: '2026-11-28T18:00:00Z', sha7: 'aaa0000' }],
    series: { 'T|M|': { 'windows|net11.0': [[0, 10, 1, 0], [2, 12, 1, 0]], 'windows|net10.0': [[1, 20, 1, 0]] } } });
  const d = M.trendData(t, 'T|M|', 'mean');
  assert.deepEqual(d.ticks, ['Nov\u00A027', 'Nov\u00A028 09:00', 'Nov\u00A028 18:00']);
  assert.equal(d.titles[1], '2026-11-28 09:00\u00A0UTC \u00B7 commit def5678 \u00B7 sample');
  const net11 = d.datasets.filter(x => x.tfm === 'net11.0')[0];
  close(net11.change.pct, 20);
});
