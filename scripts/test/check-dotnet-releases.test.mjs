import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../check-dotnet-releases.mjs', import.meta.url));
const release = (channel, runtime, phase = 'active') => ({ 'channel-version': channel, 'latest-runtime': runtime,
  'latest-release-date': '2026-11-10', 'support-phase': phase, 'release-type': 'sts', future: { unknown: true } });
const group = (tfm, runtime, extra) => ({ tfm, runtime, ...extra });
const ten = release('10.0', '10.0.10');
const eleven = release('11.0', '11.0.0');
const ga = group('net11.0', '.NET 11.0.0 (11.0.0, 11.0.26.53018)');

function run(t, channels, groups, runs = []) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dotnet-releases-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const index = path.join(dir, 'index.json'), output = path.join(dir, 'output');
  fs.writeFileSync(index, JSON.stringify({ 'releases-index': channels }));
  fs.writeFileSync(path.join(dir, 'latest.json'), JSON.stringify({ groups }));
  if (runs.length) fs.mkdirSync(path.join(dir, 'runs'));
  for (const [i, run] of runs.entries()) fs.writeFileSync(path.join(dir, 'runs', i + '.json'), JSON.stringify(run));
  const result = JSON.parse(execFileSync(process.execPath, [script, '--index-file', index, '--data', dir],
    { encoding: 'utf8', env: { ...process.env, GITHUB_OUTPUT: output } }));
  assert.deepEqual(fs.readFileSync(output, 'utf8').trimEnd().split('\n'),
    ['dispatch=' + result.dispatch, 'reason=' + result.reason, 'release_date=' + result.release_date, 'new_channels=' + result.new_channels]);
  return result;
}

test('use the highest real runtime for each TFM, not lexicographic order or file order', t => {
  const low = group('net10.0', '10.0.9');
  assert.equal(run(t, [ten, eleven], [low, ga]).dispatch, true);
  assert.equal(run(t, [ten, eleven], [group('net10.0', '10.0.12'), low, ga]).dispatch, false);
});

test('sample, smoke and dry groups are not coverage', t => {
  const result = run(t, [ten, eleven], [ga, ...[{ sample: true }, { job: 'Dry' }, { smoke: true }]
    .map(flags => group('net10.0', '10.0.11', flags))]);
  assert.equal(result.dispatch, true);
  assert.match(result.reason, /net10\.0: no real measurement/);
  assert.doesNotMatch(result.reason, /net11\.0/);
});

test('GA outranks prereleases; numeric prerelease identifiers use numeric order', t => {
  const check = (target, measured) => run(t, [ten, release('11.0', target)],
    [group('net10.0', '10.0.10'), group('net11.0', '.NET ' + measured)]).dispatch;
  assert.equal(check('11.0.0-rc.10', '11.0.0-rc.9'), true);
  assert.equal(check('11.0.0-rc.10', '11.0.0'), false);
  assert.equal(check('11.0.0', '11.0.0-rc.10'), true);
  assert.equal(check('11.0.0', '11.0.0 (11.0.0-rc.10, 11.0.26.53018)'), true);
});

test('report only uncovered active and maintenance channels without triggering a run', t => {
  const result = run(t, [ten, eleven, ...['active', 'maintenance', 'preview', 'go-live', 'rc', 'eol']
    .map((phase, i) => release((12 + i) + '.0', (12 + i) + '.0.0', phase))], [group('net10.0', '10.0.10'), ga]);
  assert.equal(result.dispatch, false);
  assert.equal(result.new_channels, '12.0,13.0');
});

test('older supported channels do not need a matrix-update issue', t => {
  const covered = [group('net10.0', '10.0.10'), ga];
  const result = run(t, [ten, eleven, release('9.0', '9.0.9', 'maintenance'), release('8.0', '8.0.1'), release('12.0', '12.0.0')], covered);
  assert.equal(result.new_channels, '12.0');
  assert.equal(result.dispatch, false);
  assert.equal(result.release_date, '');
});

test('report newest valid date among only the channels needing dispatch', t => {
  const later = { ...ten, 'latest-release-date': '2026-11-15' };
  assert.equal(run(t, [later, eleven], []).release_date, '2026-11-15');
  assert.equal(run(t, [later, eleven], [group('net10.0', '10.0.10')]).release_date, '2026-11-10');
  for (const date of [undefined, '11/15/2026', '2026-02-30']) {
    assert.throws(() => run(t, [{ ...ten, 'latest-release-date': date }, eleven], []), /Invalid latest-release-date/);
  }
});

test('a later sample cannot hide an earlier real run or count as a newer runtime', t => {
  const groups = [group('net10.0', '10.0.10'), ga].map(g => ({ ...g, rows: [{ mean: 1 }] }));
  const sample = [{ ...groups[0], runtime: '10.0.12' }, groups[1]];
  const runs = [{ groups }, { sample: true, groups: sample }];
  const latest = sample.map(g => ({ ...g, sample: true }));
  assert.equal(run(t, [ten, eleven], latest, runs).dispatch, false);
  assert.equal(run(t, [release('10.0', '10.0.12'), eleven], latest, runs).dispatch, true);
});
