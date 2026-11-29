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

test('select executable suites through direct, transitive and global references', t => {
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
  suite('Alpha', '<ProjectReference Include="..\\Shared\\A.csproj" />');
  suite('Beta', pkg('Direct'));
  suite('Gamma', '<!--' + pkg('Deep') + '-->');
  write('src/main/Shared/A.csproj', '<ProjectReference Include="B.csproj" />');
  write('src/main/Shared/B.csproj', "<PackageReference\n Version='1.0' Include='Deep' />");
  write('src/test/Tests.csproj', pkg('TestOnly'));
  write('Directory.Build.props', pkg('GlobalProps'));
  write('Directory.Build.targets', pkg('GlobalTargets'));
  const result = select(dir, 'deep,Direct');
  assert.equal(result, 'suites=Benchmarks.Alpha,Benchmarks.Beta');
  assert.deepEqual(filterSuites(discoverSuites(dir), result.slice('suites='.length)), ['Benchmarks.Alpha', 'Benchmarks.Beta']);
  assert.equal(select(dir, 'TestOnly'), 'suites=');
  for (const name of ['GlobalProps', 'GlobalTargets', '', 'Deep,bad/name']) assert.equal(select(dir, name), 'suites=all');
});

test('real repo: BenchmarkDotNet affects all suites, xunit.v3 only tests', () => {
  assert.equal(select(root, 'BenchmarkDotNet'), 'suites=all');
  assert.equal(select(root, 'xunit.v3'), 'suites=');
});
