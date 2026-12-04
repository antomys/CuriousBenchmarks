// Tests for scripts/benchmark-catalog.mjs (the build-time C# parser behind the benchmark cards).
// Run: node --test scripts/test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { maskCSharp, matchBrace, parseCSharp, cleanSummary, dedent, callCandidates, isBenchmarkAttribute, catalogFromSources, buildCatalog, applyNames, loadNames, namesProblems, MAX_SNIPPET_LINES } from '../benchmark-catalog.mjs';
import { resolveOut, buildSite } from '../build-site.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const M = createRequire(import.meta.url)(path.join(ROOT, 'site', 'js', 'model.js'));

const BENCH = [
  'using BenchmarkDotNet.Attributes;',
  '',
  'namespace Benchmarks.Demo.Benchmarks;',
  '',
  '/// <summary>',
  '///     Benchmarks of <see cref="DemoService" />.',
  '/// </summary>',
  '[MemoryDiagnoser, CategoriesColumn,',
  ' GroupBenchmarksBy(BenchmarkLogicalGroupRule.ByCategory)]',
  'public class DemoBenchmarks : DemoBase',
  '{',
  '    private const string Braces = "}{ not a block // nor a comment";',
  '    private readonly int[] _items = [1, 2, 3];',
  '',
  '    /// <summary>',
  '    ///     Counts items with <c>Count()</c>.',
  '    ///     <para>Allocates an enumerator.</para>',
  '    /// </summary>',
  '    /// <returns>Count.</returns>',
  '    [BenchmarkCategory("A"), Benchmark(Baseline = true)]',
  '    public int CountItems()',
  '    {',
  '        return _items.CountWithLinq();',
  '    }',
  '',
  '    [Benchmark]',
  '    public string Interpolated() => $"{_items.Length} {{x}} {(_items.Length > 1 ? "}" : "{")}".Wrap();',
  '',
  '    /* [Benchmark] public void Commented() { } */',
  '    [BenchmarkCategory("A")]',
  '    public void NotABenchmark() { }',
  '',
  '    [Benchmark]',
  '    public void TwoStatements()',
  '    {',
  '        var x = DemoService.CountWithLinq(_items);',
  '        DemoService.Sink(x);',
  '    }',
  '}'
].join('\n');

const SERVICE = [
  'namespace Benchmarks.Demo.Services;',
  '',
  'public static class DemoService',
  '{',
  '    /// <summary>Counts with LINQ.</summary>',
  '    public static int CountWithLinq<T>(this IEnumerable<T> items) where T : notnull',
  '    {',
  '        return items.Count();',
  '    }',
  '',
  '    public static int CountWithLinq(this List<int> items)',
  '    {',
  '        return items.Count;',
  '    }',
  '',
  '    public static string Wrap(this string s) => "[" + s + "]";',
  '    public static void Sink(int x) { }',
  '}'
].join('\n');

const BASE = [
  'namespace Benchmarks.Demo.Benchmarks;',
  '/// <summary>Shared base.</summary>',
  'public abstract class DemoBase',
  '{',
  '    /// <summary>Inherited benchmark.</summary>',
  '    [Benchmark]',
  '    public int Inherited() { return 1; }',
  '}'
].join('\n');

test('maskCSharp blanks strings, chars and comments but keeps offsets and interpolation holes', () => {
  const src = 'var a = "}{"; // {\nvar b = \'{\'; /* } */ var c = @"say ""}"""; var d = $"{x.Y("}")}";';
  const m = maskCSharp(src);
  assert.equal(m.length, src.length);
  assert.equal(m.split('\n').length, src.split('\n').length);
  assert.ok(!/[{}]/.test(m), 'no braces survive in strings, chars, comments or hole delimiters: ' + m);
  assert.ok(m.includes('x.Y('), 'hole code stays');
  const raw = 'var r = """\n  { not code }\n  """; int z() { return 1; }';
  const mr = maskCSharp(raw);
  assert.equal(matchBrace(mr, mr.indexOf('{ return')), mr.lastIndexOf('}'));
  assert.ok(!mr.includes('not code'));
});

test('isBenchmarkAttribute accepts [Benchmark] forms and rejects other attributes', () => {
  assert.ok(isBenchmarkAttribute('Benchmark'));
  assert.ok(isBenchmarkAttribute('Benchmark(Description = "For", Baseline = true)'));
  assert.ok(isBenchmarkAttribute('BenchmarkCategory(Group.List), Benchmark'));
  assert.ok(isBenchmarkAttribute('BenchmarkAttribute'));
  assert.ok(!isBenchmarkAttribute('BenchmarkCategory(Group.List)'));
  assert.ok(!isBenchmarkAttribute('GlobalSetup'));
});

test('parseCSharp finds classes, benchmark methods, summaries, lines and bodies', () => {
  const { classes } = parseCSharp(BENCH);
  assert.equal(classes.length, 1);
  const c = classes[0];
  assert.equal(c.name, 'DemoBenchmarks');
  assert.equal(c.base, 'DemoBase');
  assert.equal(c.summary, 'Benchmarks of DemoService.');
  const byName = Object.fromEntries(c.methods.map(m => [m.name, m]));
  assert.deepEqual(c.methods.filter(m => m.benchmark).map(m => m.name), ['CountItems', 'Interpolated', 'TwoStatements']);
  assert.equal(byName.NotABenchmark.benchmark, false);
  assert.ok(!byName.Commented, 'commented-out code is ignored');
  assert.equal(byName.CountItems.summary, 'Counts items with Count(). Allocates an enumerator.');
  assert.equal(byName.CountItems.line, 21);
  assert.equal(byName.CountItems.code, 'public int CountItems()\n{\n    return _items.CountWithLinq();\n}');
  assert.equal(byName.Interpolated.expression, true);
  assert.ok(byName.Interpolated.code.startsWith('public string Interpolated() => $"'));
});

test('parseCSharp reads generic signatures and constraints as one method (not the return type)', () => {
  const { classes } = parseCSharp(SERVICE);
  const names = classes[0].methods.map(m => m.name);
  assert.deepEqual(names, ['CountWithLinq', 'CountWithLinq', 'Wrap', 'Sink']);
  assert.equal(classes[0].methods[0].firstParam, 'this IEnumerable<T> items');
  assert.equal(classes[0].methods[0].summary, 'Counts with LINQ.');
});

test('callCandidates: single-statement bodies only, outermost call of the chain first', () => {
  assert.deepEqual(callCandidates('{ return _testCollections[0].TestArray.CountArray(); }'.slice(1, -1), false).map(c => c.name), ['CountArray']);
  assert.deepEqual(callCandidates(' return Serializers.JilDeserialize<SimpleModel>(_s); ', false)[0], { name: 'JilDeserialize', receiver: 'Serializers', args: 1, argList: ['_s'] });
  const lambda = callCandidates(' Items.Select(x => Svc.ToDash(x.Values)).Consume(c); ', false).map(c => c.name);
  assert.deepEqual(lambda, ['Consume', 'Select', 'ToDash']);
  assert.deepEqual(callCandidates(' var x = A.B(); A.C(x); ', false), []);
  assert.deepEqual(callCandidates(' if (a) { return A.B(); } return 0; ', false), []);
  assert.deepEqual(callCandidates(' new Foo(1).Bar() ', true).map(c => c.name), ['Bar']);
});

test('cleanSummary and dedent produce one quiet line and a capped, dedented snippet', () => {
  assert.equal(cleanSummary('\n  Getting name by .ToString(). (Boxing allocation).\n'), 'Getting name by .ToString(). (Boxing allocation).');
  assert.equal(cleanSummary('**NOTE:** uses <see cref="T:System.Enum" /> &amp; <paramref name="x" />'), 'NOTE: uses System.Enum & x');
  assert.equal(cleanSummary('<see cref="ICollection{T}" />'), 'ICollection<T>');
  const long = Array.from({ length: 20 }, (_, i) => '        line' + i).join('\n');
  const d = dedent(long).split('\n');
  assert.equal(d.length, MAX_SNIPPET_LINES);
  assert.equal(d[0], 'line0');
  assert.equal(d[d.length - 1], '\u2026');
});

test('catalogFromSources resolves service methods, overloads by receiver, inheritance and summaries', () => {
  const cat = catalogFromSources([
    { path: 'Benchmarks.Demo/Benchmarks/DemoBenchmarks.cs', text: BENCH },
    { path: 'Benchmarks.Demo/Benchmarks/DemoBase.cs', text: BASE },
    { path: 'Benchmarks.Demo/Services/DemoService.cs', text: SERVICE },
    { path: 'Benchmarks.Common/Helpers.cs', text: 'public static class Helpers { public static int Nothing() { return 0; } }' }
  ]);
  assert.deepEqual(Object.keys(cat.suites), ['Benchmarks.Demo'], 'projects without benchmarks are not suites');
  const cls = cat.suites['Benchmarks.Demo'].DemoBenchmarks;
  assert.equal(cls.summary, 'Benchmarks of DemoService.');
  const count = cls.methods.CountItems;
  assert.equal(count.title, 'Count items');
  assert.equal(count.sourcePath, 'src/main/Benchmarks.Demo/Benchmarks/DemoBenchmarks.cs');
  assert.equal(count.line, 21);
  assert.equal(count.serviceName, 'DemoService.CountWithLinq');
  assert.match(count.serviceCode, /IEnumerable<T> items/, 'int[] converts to IEnumerable<T>, not to List<int>');
  assert.equal(cls.methods.Interpolated.serviceName, 'DemoService.Wrap');
  assert.equal(cls.methods.Interpolated.summary, 'Benchmarks of DemoService.', 'falls back to the class summary');
  assert.equal(cls.methods.TwoStatements.serviceCode, undefined, 'two statements: no service snippet');
  assert.equal(cls.methods.Inherited.summary, 'Inherited benchmark.');
  assert.equal(cls.methods.NotABenchmark, undefined);
  // overload chosen from the receiver's declared type
  const cat2 = catalogFromSources([
    { path: 'Benchmarks.Demo/B.cs', text: 'public class B { private List<int> TestList = []; [Benchmark] public int L() { return TestList.CountWithLinq(); } }' },
    { path: 'Benchmarks.Demo/Services/DemoService.cs', text: SERVICE }
  ]);
  assert.match(cat2.suites['Benchmarks.Demo'].B.methods.L.serviceCode, /List<int> items/);
});

test('the real sources produce a catalog the dashboard accepts', () => {
  const cat = buildCatalog(path.join(ROOT, 'src', 'main'), 'src/main');
  const enumName = cat.suites['Benchmarks.Enum'] && cat.suites['Benchmarks.Enum'].EnumNameBenchmarks;
  assert.ok(enumName, 'Benchmarks.Enum/EnumNameBenchmarks is catalogued');
  assert.equal(enumName.methods.CustomGetName.serviceName, 'EnumNameService.CustomGetName');
  const safe = M.sanitizeCatalog(JSON.parse(JSON.stringify(cat)));
  assert.deepEqual(safe.issues, []);
  const hit = M.catalogEntry(safe, 'Benchmarks.Enum', 'EnumNameBenchmarks', 'CustomGetName');
  assert.equal(hit.entry.title, 'Hand-written switch'); // curated in scripts/benchmark-names.json
  assert.equal(hit.entry.type, 'Hand-written switch');
  assert.equal(M.classInfo(safe, 'Benchmarks.Enum', 'EnumNameBenchmarks').title, 'Enum value to its name');
  assert.equal(M.suiteTitle(safe, 'Benchmarks.Enum'), 'Enum to string');
  assert.equal(M.sourceUrl(safe, hit.entry.sourcePath, hit.entry.line), 'https://github.com/antomys/CuriousBenchmarks/blob/master/src/main/Benchmarks.Enum/Benchmarks/EnumNameBenchmarks.cs#L' + hit.entry.line);
  // without curated names the parsed title is the readable method name
  const plain = buildCatalog(path.join(ROOT, 'src', 'main'), 'src/main', null);
  assert.equal(plain.suites['Benchmarks.Enum'].EnumNameBenchmarks.methods.CustomGetName.title, 'Custom GetName');
});

// Coverage (every measured benchmark has a curated name) is reported by check-site as a note, so a new
// benchmark without a name never blocks a deploy. Here: the names file only names methods that exist.
test('benchmark-names.json separates current benchmark names from archived names', () => {
  const names = loadNames();
  assert.ok(names && names.suites, 'scripts/benchmark-names.json parses');
  const cat = buildCatalog(path.join(ROOT, 'src', 'main'), 'src/main', null);
  const stale = [];
  for (const [s, sn] of Object.entries(names.suites)) for (const [c, cn] of Object.entries(sn.classes || {})) for (const m of Object.keys(cn.methods || {})) {
    const active = !!cat.suites[s]?.[c]?.methods[m];
    const archived = cn.methods[m].archived === true;
    if (active === archived) stale.push(s + '|' + c + '|' + m);
  }
  assert.deepEqual(stale, []);
  assert.deepEqual(namesProblems(names, ['Benchmarks.Enum|EnumNameBenchmarks|CustomGetName', 'Benchmarks.Enum|EnumNameBenchmarks|Nope']), ['Benchmarks.Enum|EnumNameBenchmarks|Nope']);
});

test('archived query cards retain the original builder without linking current code', () => {
  const suite = 'Benchmarks.QueryBuilder';
  const type = 'QueryBuilderBenchmarks';
  const methods = buildCatalog().suites[suite][type].methods;
  assert.equal(methods.QueryNvcStaticStringBuilder.archived, true);
  const catalog = M.sanitizeCatalog(buildCatalog());
  assert.deepEqual(catalog.issues, []);
  const archived = M.catalogEntry(catalog, suite, type, 'QueryNvcStaticStringBuilder').entry;
  assert.match(archived.summary, /one shared static StringBuilder/);
  assert.equal(archived.sourcePath, null);
  assert.equal(archived.serviceSourcePath, null);
  const current = M.catalogEntry(catalog, suite, type, 'QueryNvcThreadCachedStringBuilder').entry;
  assert.match(current.summary, /cached per thread/);
  assert.ok(current.sourcePath);
});

test('span loops that read the span have new IDs and the old IDs are archived', () => {
  const suite = 'Benchmarks.Iterators';
  const type = 'IteratorBenchmarks';
  const source = buildCatalog(undefined, undefined, null).suites[suite][type].methods;
  const catalog = M.sanitizeCatalog(buildCatalog());
  assert.deepEqual(catalog.issues, []);
  for (const collection of ['Array', 'List']) {
    const archived = 'SpanFor' + collection, current = 'SpanIndexedFor' + collection;
    assert.ok(Object.hasOwn(source, current), current + ' is a [Benchmark] method');
    assert.ok(!Object.hasOwn(source, archived), archived + ' is no longer measured');
    assert.match(source[current].serviceCode, /sumResult \+= array\[i\]/);
    const old = M.catalogEntry(catalog, suite, type, archived).entry;
    assert.match(old.summary, /Archived runs/);
    assert.equal(old.sourcePath, null);
    const now = M.catalogEntry(catalog, suite, type, current).entry;
    assert.match(now.summary, /reads each item from the span/);
    assert.ok(now.sourcePath);
    assert.notEqual(now.op, old.op, 'archived rows must not share a comparison group with current rows');
  }
});

test('applyNames sets title, facets and note, and puts curated methods first', () => {
  const cat = { suites: { 'Benchmarks.D': { K: { methods: { B: { title: 'B', summary: 'parsed' }, A: { title: 'A' }, Z: { title: 'Z' } } } } } };
  applyNames(cat, { suites: { 'Benchmarks.D': { title: 'Demo', classes: { K: { title: 'Kay', compare: 'Thing', methods: {
    A: { type: 'Alpha', op: 'Run', note: 'Runs alpha.' }, B: { type: 'Beta' }, Missing: { type: 'x' } } } } } } });
  const k = cat.suites['Benchmarks.D'].K;
  assert.deepEqual(Object.keys(k.methods), ['A', 'B', 'Z']);
  assert.equal(k.methods.A.title, 'Alpha · Run');
  assert.equal(k.methods.A.summary, 'Runs alpha.');
  assert.equal(k.methods.B.title, 'Beta');
  assert.equal(k.methods.B.summary, 'parsed');
  assert.equal(k.title, 'Kay');
  assert.equal(cat.suiteTitles['Benchmarks.D'], 'Demo');
});

test('build-site publishes data/catalog.json and verifies it', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-catalog-'));
  try {
    const siteDir = path.join(base, 'site'), dataDir = path.join(base, 'data'), srcDir = path.join(base, 'src');
    fs.cpSync(path.join(ROOT, 'site'), siteDir, { recursive: true });
    fs.mkdirSync(dataDir); fs.writeFileSync(path.join(dataDir, 'index.json'), '{"runs":[]}\n');
    fs.mkdirSync(path.join(srcDir, 'Benchmarks.Demo'), { recursive: true });
    fs.writeFileSync(path.join(srcDir, 'Benchmarks.Demo', 'DemoBenchmarks.cs'), BENCH);
    const out = resolveOut(path.join(base, 'out'));
    buildSite({ out, siteDir, dataDir, srcDir });
    const cat = JSON.parse(fs.readFileSync(path.join(out, 'data', 'catalog.json'), 'utf8'));
    assert.ok(cat.suites['Benchmarks.Demo'].DemoBenchmarks.methods.CountItems);
    fs.writeFileSync(path.join(dataDir, 'catalog.json'), '{}');
    assert.throws(() => buildSite({ out, siteDir, dataDir, srcDir }), /must not contain catalog\.json/);
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

const bench = (cls, body, extra = '') => ({ path: 'Benchmarks.X/' + cls + '.cs', text: `namespace X;\npublic partial class B {\n${extra}\n${body}\n}\n` });
const svcOf = (files, method) => { const e = catalogFromSources(files).suites['Benchmarks.X'].B.methods[method]; return e.serviceCode ? e.serviceCode.split('\n')[0] : null; };

test('same-arity overloads are told apart by argument type, not parameter name', () => {
  const svc = { path: 'Benchmarks.X/Svc.cs', text: `public static class Svc {
    public static ICollection<T>? Json<T>(string text) { return null; }
    public static string Json<T>(T[] models) { return ""; }
    public static int Foreach(this int[] inputArray) { return 0; }
    public static int Foreach(this ICollection<int> inputCollection) { return 0; }
  }` };
  const files = [svc, bench('B', `
    [Benchmark] public string Ser() { return Svc.Json(_models); }
    [Benchmark] public int ViaCollection() { return TestCollectionArray.Foreach(); }
    [Benchmark] public int ViaArray() { return TestArray.Foreach(); }`,
  'private Model[] _models = []; protected ICollection<int> TestCollectionArray = default!; protected int[] TestArray = default!;')];
  assert.match(svcOf(files, 'Ser'), /string Json<T>\(T\[\] models\)/);
  assert.match(svcOf(files, 'ViaCollection'), /this ICollection<int>/); // not int[] although the field name contains "Array"
  assert.match(svcOf(files, 'ViaArray'), /this int\[\]/);
});

test('field types come from base classes and bodiless "class X : Base;" partials', () => {
  const files = [
    { path: 'Benchmarks.X/Base.cs', text: 'public class Base { protected List<int> Items = default!; }' },
    { path: 'Benchmarks.X/B.cs', text: 'public partial class B : Base;' },
    { path: 'Benchmarks.X/B2.cs', text: 'public partial class B { [Benchmark] public int Sum() { return Items.Total(); } }' },
    { path: 'Benchmarks.X/Svc.cs', text: 'public static class Svc { public static int Total(this int[] a) { return 0; } public static int Total(this List<int> a) { return 1; } }' }
  ];
  assert.match(svcOf(files, 'Sum'), /this List<int>/);
});

test('unresolvable overloads omit the service snippet instead of guessing', () => {
  const files = [
    { path: 'Benchmarks.X/Svc.cs', text: 'public static class Svc { public static string Dash(this IEnumerable<string> v) { return ""; } public static string Dash(params string[] v) { return ""; } }' },
    bench('B', '[Benchmark] public void Run() { Items.Select(m => Svc.Dash(m.Values)).Consume(c); }', 'private Model[] Items = [];')
  ];
  assert.equal(svcOf(files, 'Run'), null);
});

test('a differing return type breaks ties between equally good overloads', () => {
  const files = [
    { path: 'Benchmarks.X/Svc.cs', text: 'public static class Svc { public static int Make(string a) { return 0; } public static string Make(string b) { return ""; } }' },
    bench('B', '[Benchmark] public string Run() { return Svc.Make(Name); }', 'private string Name = "";')
  ];
  assert.match(svcOf(files, 'Run'), /string Make/);
});

test('"record struct X" is parsed as a type named X', () => {
  const names = parseCSharp('public readonly record struct Pt(int X) { public int A() { return 1; } }\npublic record class Q { }').classes.map(c => c.name);
  assert.deepEqual(names, ['Pt', 'Q']);
});


test('sort comparisons separate full ordering, selection and reused input', () => {
  const suite = 'Benchmarks.SortArrayByArray';
  const type = 'SortBenchmarks';
  const catalog = M.sanitizeCatalog(buildCatalog());
  const methods = catalog.suites[suite][type].methods;
  const full = ['OrderV1', 'OrderV1Improved', 'OrderV2'].map(name =>
    Object.hasOwn(methods, name + 'Enumerated') ? name + 'Enumerated' : name);
  const selection = ['OrderV3', 'OrderV3Improved'];
  const inPlace = ['OrderV4'];
  const rows = [...full, ...selection, ...inPlace].map(method => ({ type, method, params: 'Size=10', mean: 100 }));
  for (const metadata of [catalog, null]) {
    const [sort] = M.compareMatrix([{ suite, os: 'ubuntu', tfm: 'net11.0', rows }], suite, metadata);
    const workloads = Object.fromEntries(sort.sets.map(set => [set.op, set.rows.map(row => row.method).sort()]));
    assert.deepEqual(workloads, {
      'Order all models without mutating input': full.slice().sort(),
      'Select the first match per reference ID': selection,
      'Sort in place with reused input': inPlace,
    });
  }
});

test('sort comparisons separate archived timings before and during rollout', () => {
  const suite = 'Benchmarks.SortArrayByArray';
  const type = 'SortBenchmarks';
  const params = 'Size=10000';
  const oldNames = ['OrderV1', 'OrderV1Improved', 'OrderV2'];
  const currentNames = oldNames.map(name => name + 'Enumerated');
  const catalog = M.sanitizeCatalog(buildCatalog());
  const group = (os, tfm, methods) => ({
    suite, os, tfm, rows: methods.map(method => ({ type, method, params, mean: 100 })),
  });
  const old = group('ubuntu', 'net10.0', oldNames);
  const current = group('windows', 'net11.0', currentNames);

  for (const metadata of [catalog, null]) {
    for (const rollout of [[old], [current, old]]) {
      const [sort] = M.compareMatrix(rollout, suite, metadata);
      const archive = sort.sets.find(set => set.archived);
      assert.ok(archive, 'historical rows need an unranked archive group');
      assert.equal(archive.op, 'Archived: deferred query construction');
      assert.deepEqual(archive.rows.map(row => row.method).sort(), oldNames.slice().sort());
      assert.ok(archive.rows.every(row => Object.keys(row.cells).join() === 'ubuntu|net10.0'));
      const active = sort.sets.filter(set => !set.archived).flatMap(set => set.rows);
      assert.deepEqual(active.map(row => row.method).sort(), rollout.includes(current) ? currentNames.slice().sort() : []);
      assert.ok(active.every(row => Object.keys(row.cells).join() === 'windows|net11.0'));
    }
  }
});

test('string benchmarks that return their result have new IDs and the old IDs are archived', () => {
  const suite = 'Benchmarks.String';
  const types = {
    GenerationBenchmarks: ['OriginalRandom', 'HashSetRandom', 'SpanOwnerRandom', 'ArrayPoolRandom', 'CryptoMlkPwger'],
    SingleDashStringBenchmarks: ['DashFormatSpanOwner', 'DashFormatRegex', 'DashFormatArrayPool'],
    SingleLinkStringBenchmarks: ['LinkFormatSpanOwner', 'LinkFormatRegex', 'LinkFormatArrayPool'],
  };
  const built = buildCatalog(undefined, undefined, null).suites[suite];
  const catalog = M.sanitizeCatalog(buildCatalog());
  assert.deepEqual(catalog.issues, []);
  for (const [type, methods] of Object.entries(types)) {
    for (const archived of methods) {
      const current = archived + 'String';
      assert.ok(Object.hasOwn(built[type].methods, current), current + ' is a [Benchmark] method');
      assert.ok(!Object.hasOwn(built[type].methods, archived), archived + ' is no longer measured');
      assert.doesNotMatch(built[type].methods[current].code, /\.Consume\(/, current + ' must not enumerate the string');
      const old = M.catalogEntry(catalog, suite, type, archived).entry;
      assert.match(old.summary, /one character at a time/);
      assert.equal(old.sourcePath, null);
      const now = M.catalogEntry(catalog, suite, type, current).entry;
      assert.ok(now.sourcePath);
      assert.notEqual(now.op, old.op, 'archived rows must not share a comparison group with current rows');
    }
  }
});
