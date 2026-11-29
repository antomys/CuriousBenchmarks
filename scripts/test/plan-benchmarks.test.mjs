import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { discoverSuites, resolveScope } from '../plan-benchmarks.mjs';

const script = fileURLToPath(new URL('../plan-benchmarks.mjs', import.meta.url));
const ROOT = path.resolve(path.dirname(script), '..');
const plan = (env) => {
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'plan-')), 'out');
  const r = spawnSync(process.execPath, [script], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, BENCH_SUITES: '', BENCH_SCOPE: '', BENCH_REASON: '', BENCH_RECOVERY: '', BENCH_OS: '', BENCH_TFMS: '', ...env, GITHUB_OUTPUT: out } });
  assert.equal(r.status, 0, r.stderr);
  return Object.fromEntries(fs.readFileSync(out, 'utf8').trim().split('\n').map(l => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
};

test('scope: unset keeps manual semantics, empty plans nothing, list narrows', () => {
  const all = discoverSuites();
  assert.equal(resolveScope(all, ''), null);
  assert.deepEqual(resolveScope(all, 'empty'), []);
  assert.deepEqual(resolveScope(all, 'all'), all);
  assert.deepEqual(resolveScope(all, 'Benchmarks.Enum,Benchmarks.String'), ['Benchmarks.Enum', 'Benchmarks.String']);
  assert.equal(plan({}).empty, 'false', 'empty suites input still means all');
  assert.equal(JSON.parse(plan({}).suites).length, all.length);
});

test('runtime dispatch ignores suite, OS and TFM narrowing', () => {
  const o = plan({ BENCH_REASON: 'dotnet-runtime', BENCH_SUITES: 'Enum', BENCH_OS: 'ubuntu-latest', BENCH_TFMS: 'net10.0' });
  assert.deepEqual(JSON.parse(o.plan), JSON.parse(plan({}).plan));
  assert.equal(Number(o.legs), discoverSuites().length * 6);
});

test('recovery overrides every matrix filter, but preserves the requested job', () => {
  const narrow = { BENCH_SUITES: 'Enum', BENCH_OS: 'windows-latest', BENCH_TFMS: 'net11.0', BENCH_JOB: 'dry' };
  assert.equal(plan(narrow).legs, '1'); // topic dispatch: no recovery output
  const recovered = plan({ ...narrow, BENCH_SCOPE: 'empty', BENCH_RECOVERY: 'true' });
  assert.deepEqual(JSON.parse(recovered.plan), JSON.parse(plan({ BENCH_JOB: 'dry' }).plan));
});

test('empty scope yields no legs and no runner flags', () => {
  const o = plan({ BENCH_SCOPE: 'empty' });
  assert.equal(o.empty, 'true');
  assert.equal(o.legs, '0');
  for (const k of ['run-ubuntu', 'run-macos', 'run-windows']) assert.equal(o[k], 'false');
  assert.deepEqual(JSON.parse(o.plan).suites, []);
});

test('non-empty scope plans the selected suites on every runner', () => {
  const o = plan({ BENCH_SCOPE: 'Benchmarks.Enum' });
  assert.equal(o.empty, 'false');
  assert.deepEqual(JSON.parse(o.suites), ['Benchmarks.Enum']);
  assert.equal(o['run-macos'], 'true');
  assert.equal(o.legs, '6');
});
