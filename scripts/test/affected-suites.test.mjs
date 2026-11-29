import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { discoverSuites, filterSuites } from '../plan-benchmarks.mjs';

const script = fileURLToPath(new URL('../affected-suites.mjs', import.meta.url));
const root = path.resolve(path.dirname(script), '..');
const select = (cwd, names) => execFileSync(process.execPath, [script, '--packages', names], { cwd, encoding: 'utf8' }).trimEnd();

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'affected-suites-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  function write(file, content) {
    const dest = path.join(dir, file);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, '<Project>' + content + '</Project>');
  }
  const exe = '<PropertyGroup><OutputType>Exe</OutputType></PropertyGroup>';
  const pkg = name => '<PackageReference Include="' + name + '" />';
  function suite(name, items) { write('src/main/Benchmarks.' + name + '/Benchmarks.' + name + '.csproj', exe + items); }
  return { dir, write, pkg, suite };
}

test('select executable suites through direct, transitive and global references', t => {
  const { dir, write, pkg, suite } = fixture(t);
  suite('Alpha', '<ProjectReference Include="..\\Shared\\A.csproj" />');
  suite('Beta', pkg('Direct'));
  suite('Gamma', '<!--' + pkg('Deep') + '-->');
  write('src/main/Shared/A.csproj', '<ProjectReference Include="B.csproj" />');
  write('src/main/Shared/B.csproj', "<PackageReference\n Version='1.0' Include='Deep' />");
  write('src/test/Tests.csproj', pkg('TestOnly'));
  write('src/main/Unreachable.csproj', pkg('Unreachable'));
  write('Directory.Build.props', pkg('GlobalProps'));
  write('Directory.Build.targets', pkg('GlobalTargets'));
  const result = select(dir, 'deep,Direct');
  assert.equal(result, 'suites=Benchmarks.Alpha,Benchmarks.Beta');
  assert.deepEqual(filterSuites(discoverSuites(dir), result.slice('suites='.length)), ['Benchmarks.Alpha', 'Benchmarks.Beta']);
  assert.equal(select(dir, 'TestOnly'), 'suites=');
  for (const name of ['GlobalProps', 'GlobalTargets', '', 'Deep,bad/name', 'Deep,Missing', 'TestOnly,Missing', 'Unreachable']) assert.equal(select(dir, name), 'suites=all');
});

test('literal imports are followed relative to each importing file', t => {
  const { dir, write, pkg, suite } = fixture(t);
  suite('Alpha', pkg('One'));
  suite('Beta', '');
  write('Directory.Build.targets', '<Import Project="build/shared.targets" />');
  write('build/shared.targets', '<Import Project="nested/common.props" />');
  write('build/nested/common.props', pkg('One'));
  assert.equal(select(dir, 'One'), 'suites=all');
  write('build/nested/common.props', pkg('Other'));
  assert.equal(select(dir, 'One'), 'suites=Benchmarks.Alpha');
});

for (const [label, file, content] of [
  ['global package', 'Directory.Packages.props', '<GlobalPackageReference Include="Another" />'],
  ['nested props', 'src/test/Directory.Build.props', ''],
  ['nested targets', 'elsewhere/Directory.Build.targets', ''],
  ['missing import', 'Directory.Build.props', '<Import Project="missing.props" />'],
  ['dynamic import', 'Directory.Build.targets', '<Import Project="$(Unknown)/common.props" />'],
]) test(label + ' prevents narrowing the suite list', t => {
  const { dir, write, pkg, suite } = fixture(t);
  suite('Alpha', pkg('One'));
  suite('Beta', '');
  write(file, content);
  assert.equal(select(dir, 'One'), 'suites=all');
});

test('real repo: BenchmarkDotNet affects all suites, xunit.v3 only tests', () => {
  assert.equal(select(root, 'System.Text.Json'), 'suites=all');
  assert.equal(select(root, 'BenchmarkDotNet'), 'suites=all');
  assert.equal(select(root, 'xunit.v3'), 'suites=');
});
