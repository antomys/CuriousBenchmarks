import { test } from 'node:test';
import { selectChanges } from '../affected-suites.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../affected-suites.mjs', import.meta.url));
const testRoot = 'src/test/Benchmarks.Tests.Unit';
const packageFile = 'Directory.Packages.props';
const main = suite => 'src/main/Benchmarks.' + suite;
const source = suite => main(suite) + '/Program.cs';
const project = content => '<Project>' + content + '</Project>\n';
const pkg = name => '<PackageReference Include="' + name + '" />';
const ref = file => '<ProjectReference Include="' + file + '" />';
const exe = '<PropertyGroup><OutputType>Exe</OutputType></PropertyGroup>';
const packages = ({ production = '1.0.0', testOnly = '1.0.0', unchanged = '1.0.0' } = {}) => project(
  '<ItemGroup>\n' + [
    ['Production.Dependency', production], ['Test.Only', testOnly], ['Other.Dependency', unchanged],
  ].map(([name, version]) => '  <PackageVersion Include="' + name + '" Version="' + version + '" />').join('\n') + '\n</ItemGroup>',
);

// Representative files and actual declared namespaces, not a naming convention.
const testFiles = [
  ['Benchmark.CollectionSize/AnyLengthServiceTests.cs', 'CollectionSize'],
  ['Benchmark.DynamicPredicateParser/ParserBenchmarksTests.cs', 'DynamicPredicateParser'],
  ['Benchmark.Enum/EnumNameTests.cs', 'Benchmark.Enum'],
  ['Benchmark.Enum/EnumValueTests.cs', 'Benchmark.Enum'],
  ['Benchmark.Flattening/FlatBenchmarksTests.cs', 'Flattening'],
  ['Benchmark.GroupByVsDistinct/LinqTests.cs', 'Benchmark.GroupByVsDistinct'],
  ['Benchmark.Iterators/IteratorTests.cs', 'Benchmark.Iterators'],
  ['Benchmark.QueryBuilder/QueryTests.cs', 'Benchmark.QueryBuilder'],
  ['Benchmark.Serializers/Json/JilTests.cs', 'Benchmark.Serializers.Json'],
  ['Benchmark.SerializersBinary/BinarySerializerTests.cs', 'SerializersBinary'],
  ['Benchmark.SortArrayByArray/EnumerableExtensionsTests.cs', 'SortArrayByArray'],
  ['Benchmark.String/GenerationTests.cs', 'Benchmark.String'],
];
const sharedTestModel = 'Benchmark.Serializers/Models/TestModel.cs';
const filter = (...namespaces) => namespaces.map(ns => 'FullyQualifiedName~Benchmarks.Tests.Unit.' + ns).join('|');

function fixture(t) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'changed-files-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  // Don't inherit repository/index overrides from Git hooks or a CI checkout.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)));
  env.GIT_CONFIG_NOSYSTEM = '1';
  env.GIT_CONFIG_GLOBAL = path.join(cwd, 'nonexistent-gitconfig');
  const options = { cwd, env, encoding: 'utf8' };
  const git = (...args) => execFileSync('git', args, options).trim();
  const run = (args, input = '') => execFileSync(process.execPath, [script, ...args], { ...options, input }).trimEnd();
  const write = (file, content) => {
    const dest = path.join(cwd, file);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, content);
  };
  const commit = message => {
    git('add', '-A');
    git('-c', 'core.hooksPath=.git/no-hooks', '-c', 'commit.gpgsign=false', 'commit', '-qm', message);
    return git('rev-parse', 'HEAD');
  };
  const explicit = (...files) => run(['--changed-files', '-'], files.join('\n') + (files.length ? '\n' : ''));
  function revision(base, head, ...args) {
    return run(['--base', base, '--head', head, ...args]);
  }
  git('init', '-q', '--template=');
  git('config', 'user.name', 'Changed-files tests');
  git('config', 'user.email', 'changed-files@example.invalid');
  git('config', 'core.autocrlf', 'false');
  for (const [suite, items] of [
    ['Enum', ref('../Bridge/Bridge.csproj')],
    ['CollectionSize', ref('../Library/Library.csproj')],
    ['Serializers', pkg('Other.Dependency')],
    ['SerializersBinary', ''],
    ['NoTests', ''],
  ]) {
    write(main(suite) + '/Benchmarks.' + suite + '.csproj', project(exe + '<ItemGroup>' + items + '</ItemGroup>'));
    write(source(suite), '// fixture\n');
  }
  write('src/main/Bridge/Bridge.csproj', project('<ItemGroup>' + ref('../Library/Library.csproj') + '</ItemGroup>'));
  write('src/main/Library/Library.csproj', project('<ItemGroup>' + pkg('Production.Dependency') + '</ItemGroup>'));
  write('src/main/Library/Value.cs', 'class Value {}\n');
  write(testRoot + '/Benchmarks.Tests.Unit.csproj', project('<ItemGroup>' + pkg('Test.Only') + '</ItemGroup>'));
  for (const [file, ns] of testFiles) write(testRoot + '/' + file, 'namespace Benchmarks.Tests.Unit.' + ns + ';\nclass Sample {}\n');
  write(testRoot + '/' + sharedTestModel, 'namespace Benchmarks.Tests.Unit.Benchmark.Serializers.Models;\nclass TestModel {}\n');
  write(packageFile, packages());
  const base = commit('base');
  return { cwd, base, commit, explicit, git, revision, run, write };
}

function scope(stdout, suites, tests, message = 'unexpected scope') {
  // No dependency on the order of output lines, paths, suites, or filters.
  const normalize = (line, separator) => {
    const index = line.indexOf('=');
    return line.slice(0, index + 1) + line.slice(index + 1).split(separator).sort().join(separator);
  };
  const actual = stdout.split(/\r?\n/).map(line => normalize(line, line.startsWith('suites=') ? ',' : '|')).sort();
  assert.deepEqual(actual, [normalize('suites=' + suites, ','), normalize('tests=' + tests, '|')], message);
}

test('an explicit list file selects one suite; stdin unions and deduplicates suites', t => {
  const { explicit, run, write } = fixture(t);
  write('changed paths.txt', source('Enum') + '\r\n');
  scope(run(['--changed-files', 'changed paths.txt']), 'Benchmarks.Enum', filter('Benchmark.Enum'));
  scope(explicit(source('CollectionSize'), source('Enum'), source('Enum')), 'Benchmarks.CollectionSize,Benchmarks.Enum', filter('CollectionSize', 'Benchmark.Enum'));
  const dockerfile = main('Enum') + '/Dockerfile';
  write(dockerfile, 'FROM scratch\n');
  scope(explicit(dockerfile), 'Benchmarks.Enum', filter('Benchmark.Enum'));
  scope(explicit(source('NoTests')), 'Benchmarks.NoTests', 'all');
  scope(explicit(), '', 'none');
});

test('non-suite library code reaches both direct and transitive consumer suites', t => {
  const { explicit } = fixture(t);
  scope(explicit('src/main/Library/Value.cs'), 'Benchmarks.CollectionSize,Benchmarks.Enum', 'all');
  scope(explicit('src/main/Bridge/Bridge.csproj'), 'Benchmarks.Enum', 'all');
});

test('central package versions are compared at refs, not in the working tree', t => {
  const { base, commit, revision, run, write } = fixture(t);
  write(packageFile, packages({ production: '2.0.0' }));
  const head = commit('production dependency version bump');
  write(packageFile, packages({ unchanged: '9.0.0' }));
  const impacted = 'Benchmarks.CollectionSize,Benchmarks.Enum';
  scope(revision(base, head), impacted, filter('CollectionSize', 'Benchmark.Enum'));
  scope(run(['--changed-files', '-', '--base', base, '--head', head], packageFile + '\n'), impacted, filter('CollectionSize', 'Benchmark.Enum'));
});

test('test-only package bumps run all tests; mixed bumps also select the production consumers', t => {
  const { base, commit, revision, write } = fixture(t);
  write(packageFile, packages({ testOnly: '2.0.0' }));
  const testHead = commit('test-only dependency version bump');
  scope(revision(base, testHead), '', 'all');
  write(packageFile, packages({ production: '2.0.0', testOnly: '2.0.0' }));
  const mixedHead = commit('production dependency version bump');
  scope(revision(base, mixedHead), 'Benchmarks.CollectionSize,Benchmarks.Enum', 'all');
});

test('a centrally updated package reaches suite and test consumers through imports', t => {
  const { commit, revision, run, write } = fixture(t);
  const references = project('<ItemGroup>' + pkg('Production.Dependency') + '</ItemGroup>');
  write(main('SerializersBinary') + '/Benchmarks.SerializersBinary.csproj', project(exe + '<Import Project="Dependencies.props" />'));
  write(main('SerializersBinary') + '/Dependencies.props', references);
  write(testRoot + '/Benchmarks.Tests.Unit.csproj', project('<Import Project="Dependencies.props" />'));
  write(testRoot + '/Dependencies.props', references);
  const base = commit('import suite and test package references');

  write(packageFile, packages({ production: '2.0.0' }));
  const head = commit('update the shared package');
  const consumers = 'Benchmarks.CollectionSize,Benchmarks.Enum,Benchmarks.SerializersBinary';
  assert.equal(run(['--packages', 'Production.Dependency']), 'suites=' + consumers);
  scope(revision(base, head), consumers, 'all');
});

test('unsupported central package file changes request full scope', t => {
  const { base, commit, revision, write } = fixture(t);
  const bumped = packages({ production: '2.0.0' });
  write(packageFile, bumped.replace('<Project>', '<Project>\n  <PropertyGroup><CentralPackageTransitivePinningEnabled>true</CentralPackageTransitivePinningEnabled></PropertyGroup>'));
  const propertyHead = commit('change central package policy');
  scope(revision(base, propertyHead), 'all', 'all');
  write(packageFile, bumped.replace('<ItemGroup>', '<ItemGroup Condition="\'$(TargetFramework)\' == \'net10.0\'">'));
  const conditionalHead = commit('change the scope of central package versions');
  scope(revision(base, conditionalHead), 'all', 'all');
});

test('global build and benchmark configuration is not narrowed', t => {
  const { explicit } = fixture(t);
  for (const file of ['Directory.Build.props', 'Directory.Build.targets', 'global.json', 'Benchmarks.sln']) {
    scope(explicit(file), 'all', 'all', file);
  }
  for (const file of ['.github/workflows/benchmarks.yml', '.github/workflows/benchmark-leg.yml', 'scripts/plan-benchmarks.mjs', 'scripts/workflow-history.mjs', 'scripts/ingest.mjs']) {
    scope(explicit(file), 'all', 'all', file);
  }
});

test('known test folders use real namespaces, including JSON and binary serializers', t => {
  const { explicit } = fixture(t);
  for (const [file, ns] of testFiles) {
    scope(explicit(testRoot + '/' + file), '', filter(ns), file);
  }
  scope(explicit(
    testRoot + '/Benchmark.Serializers/Json/JilTests.cs',
    testRoot + '/Benchmark.SerializersBinary/BinarySerializerTests.cs',
    testRoot + '/Benchmark.Enum/EnumNameTests.cs',
    testRoot + '/Benchmark.Enum/EnumValueTests.cs',
  ), '', filter('Benchmark.Serializers.Json', 'SerializersBinary', 'Benchmark.Enum'));
});

test('shared and unrecognized test files use the full unit-test scope', t => {
  const { explicit, write } = fixture(t);
  for (const file of ['GlobalUsings.cs', 'Benchmarks.Tests.Unit.csproj', sharedTestModel, 'Unmapped/NewTests.cs']) {
    scope(explicit(testRoot + '/' + file), '', 'all', file);
  }
  const outsideProject = 'src/test/Shared/Helpers.cs';
  write(outsideProject, 'class Helpers {}\n');
  scope(explicit(outsideProject), '', 'all');
});

test('docs, site, assets, Markdown, unrelated workflows, and unrelated scripts do not trigger runs', t => {
  const { explicit } = fixture(t);
  for (const file of [
    'docs/data/result.json', 'site/styles.css', 'assets/logo.png', 'README.md',
    main('Enum') + '/NOTES.MD', testRoot + '/NOTES.md', '.github/workflows/pages.yml', 'scripts/build-site.mjs',
  ]) scope(explicit(file), '', 'none', file);
});

test('CI workflow changes run all tests without any benchmark suites', t => {
  const { explicit } = fixture(t);
  scope(explicit('.github/workflows/ci.yml'), '', 'all');
  scope(explicit('coverlet.runsettings'), '', 'all');
});

test('selection diagnostics keep paths containing newlines on one line', t => {
  const log = t.mock.method(console, 'error', () => {});
  for (const f of ['unknown\n::notice::file', testRoot + '/shared\n::notice::file.cs']) {
    selectChanges(path.resolve(path.dirname(script), '..'), [f]);
    const [message] = log.mock.calls.at(-1).arguments;
    assert.ok(message.includes(JSON.stringify(f)));
    assert.doesNotMatch(message, /[\r\n]/);
  }
});

test('package diagnostics quote both a test dependency and unresolved package lists', t => {
  const { cwd } = fixture(t);
  const log = t.mock.method(console, 'error', () => {});
  const after = packages({ testOnly: '2.0.0' }).replaceAll('Other.Dependency', 'Unknown.Dependency');
  selectChanges(cwd, [packageFile], () => [packages(), after]);
  assert.ok(log.mock.calls.some(c => c.arguments[0].includes('test package "test.only"')));
  assert.ok(log.mock.calls.some(c => c.arguments[0].includes('["other.dependency","test.only","unknown.dependency"]')));
});

test('unknown source and a missing dependency graph request full scope', t => {
  const { base, commit, explicit, revision, write } = fixture(t);
  scope(explicit('src/unknown/Changes.cs'), 'all', 'all');
  scope(explicit('src/main/Unmapped/Unknown.cs'), 'all', 'all');
  write('src/main/Bridge/Bridge.csproj', project('<ItemGroup>' + ref('../Missing/Missing.csproj') + '</ItemGroup>'));
  const head = commit('unresolvable project reference');
  scope(revision(base, head), 'all', 'all');
});

test('missing history requests full scope instead of treating the diff as empty', t => {
  const { base, explicit, revision, run } = fixture(t);
  scope(run(['--head', base]), 'all', 'all');
  const unavailable = '0'.repeat(40);
  scope(revision(unavailable, base), 'all', 'all');
  scope(revision(unavailable, base, '--push'), 'all', 'all');
  scope(explicit(packageFile), 'all', 'all');
});

test('a diverged PR uses the merge base; the same range is unsafe for a push', t => {
  const { base, commit, git, revision, write } = fixture(t);
  write('global.json', '{}\n');
  write(packageFile, packages({ unchanged: '2.0.0' }));
  const target = commit('base branch only');
  git('checkout', '-q', '--detach', base);
  write(source('SerializersBinary'), '// PR change\n');
  write(packageFile, packages({ production: '2.0.0' }));
  const head = commit('feature branch only');
  scope(revision(target, head), 'Benchmarks.CollectionSize,Benchmarks.Enum,Benchmarks.SerializersBinary',
    filter('CollectionSize', 'Benchmark.Enum', 'SerializersBinary'));
  scope(revision(target, head, '--push'), 'all', 'all');
});

test('a push compares the whole before/after range; a rewind falls back to all', t => {
  const { base, commit, revision, write } = fixture(t);
  write(source('Enum'), '// first pushed commit\n');
  commit('first pushed commit');
  write(source('SerializersBinary'), '// second pushed commit\n');
  const head = commit('second pushed commit');
  scope(revision(base, head, '--push'), 'Benchmarks.Enum,Benchmarks.SerializersBinary', filter('Benchmark.Enum', 'SerializersBinary'));
  scope(revision(head, base, '--push'), 'all', 'all');
  scope(revision(head, head, '--push'), '', 'none');
});

test('moves count both paths, even if the destination is ignored', t => {
  const { base, commit, git, revision, write } = fixture(t);
  const moved = main('CollectionSize') + '/Moved.cs';
  git('mv', source('Enum'), moved);
  const acrossSuites = commit('move source between suites');
  scope(revision(base, acrossSuites), 'Benchmarks.CollectionSize,Benchmarks.Enum', filter('CollectionSize', 'Benchmark.Enum'));

  write('docs/index.md', '# Fixture docs\n');
  git('mv', moved, 'docs/Moved.cs');
  const intoDocs = commit('move source out of suites');
  scope(revision(acrossSuites, intoDocs, '--push'), 'Benchmarks.CollectionSize', filter('CollectionSize'));
});

test('legacy --packages emits the suites output only', t => {
  const { run } = fixture(t);
  assert.equal(run(['--packages', 'Test.Only']), 'suites=');
  assert.equal(run(['--packages', 'Production.Dependency']), 'suites=Benchmarks.CollectionSize,Benchmarks.Enum');
});