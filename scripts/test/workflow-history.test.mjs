import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { selectHistory } from '../workflow-history.mjs';

const run = (id, extra = {}) => ({ id, head_sha: 'sha' + id, head_branch: 'master', event: 'push',
  created_at: '2026-01-0' + id + 'T00:00:00Z', conclusion: 'success', status: 'completed', ...extra });
const dispatch = { event: 'workflow_dispatch' };
const cancelled = { conclusion: 'cancelled' };
const page = (...workflow_runs) => ({ workflow_runs });
const select = (mode, history, ancestors = ['sha1', 'sha4', 'before']) =>
  selectHistory(history, mode, run(8).created_at, sha => ancestors.includes(sha), 'before');
const full = { recovery: true, base: '' };

test('benchmark push prefers the newest eligible completion, then before, never an older run', () => {
  const history = page(run(7, { head_branch: 'topic', ...cancelled }), run(1), run(4, dispatch),
    run(6, { status: 'in_progress', conclusion: null }));
  assert.deepEqual(select('benchmarks', history), { recovery: false, base: 'sha4' });
  assert.equal(select('benchmarks', history, ['sha1', 'before']).base, 'before');
  assert.equal(select('benchmarks', history, ['sha1']).base, '');
});

test('a sparse benchmark page uses before if ancestral, else the full matrix', () => {
  const irrelevant = page(run(2, { ...dispatch, display_title: 'Benchmarks (dry)' }));
  assert.deepEqual(select('benchmarks', irrelevant), { recovery: false, base: 'before' });
  assert.deepEqual(select('benchmarks', irrelevant, []), full);
});

test('failed benchmark heads are never diff bases and do not clear a cancellation', () => {
  for (const conclusion of ['failure', 'timed_out', 'startup_failure']) {
    const failed = run(4, { conclusion });
    assert.deepEqual(select('benchmarks', page(run(1), failed)), { recovery: false, base: 'before' });
    assert.deepEqual(select('benchmarks', page(run(1), failed), ['sha1', 'sha4']), full);
    assert.deepEqual(select('benchmarks', page(run(2, cancelled), failed)), full);
  }
});

test('only an eligible success clears a cancellation; marked dispatches never count as bases', () => {
  const lost = run(2, cancelled);
  assert.deepEqual(select('benchmarks', page(lost)), full);
  for (const display_title of ['Benchmarks (no-publish)', 'Benchmarks (dry)']) {
    const marked = run(4, { ...dispatch, display_title });
    assert.deepEqual(select('benchmarks', page(lost, marked)), full);
    assert.equal(select('benchmarks', page(run(1), marked)).base, 'sha1');
    // A push commit title resembling a dispatch marker is not a dispatch marker.
    assert.deepEqual(select('benchmarks', page(lost, run(4, { display_title }))), { recovery: false, base: 'sha4' });
  }
  assert.deepEqual(select('benchmarks', page(lost, run(4, dispatch))), { recovery: false, base: 'sha4' });
});

test('a rerun ignores equal or later creation times for both base and recovery decisions', () => {
  const simultaneous = run(7, { created_at: run(8).created_at });
  for (const conclusion of ['success', 'cancelled']) {
    const history = page(run(1), { ...simultaneous, conclusion }, run(8, { conclusion }), run(9, { conclusion }));
    for (const mode of ['ci', 'benchmarks']) {
      assert.equal(select(mode, history, ['sha1', 'sha7', 'sha8', 'sha9']).base, 'sha1');
      assert.throws(() => selectHistory(history, mode, '', () => true, 'before'), /creation time/);
    }
  }
});

test('CI skips unsuccessful, dispatch and diverged heads, even across pages', () => {
  const pages = [page(run(6, { conclusion: 'failure' }), run(5, cancelled), run(4, dispatch)), page(run(1), run(3))];
  assert.equal(select('ci', pages, ['sha1', 'sha4', 'sha5', 'sha6']).base, 'sha1');
  assert.equal(select('ci', pages, ['sha1', 'sha3']).base, 'sha3');
  assert.equal(select('ci', pages, ['before', 'sha4', 'sha5', 'sha6']).base, '');
});

const workflow = name => readFileSync(new URL('../../.github/workflows/' + name + '.yml', import.meta.url), 'utf8');
test('benchmark history only scans one page of completed master runs on master', () => {
  const benchmarks = workflow('benchmarks');
  const step = benchmarks.split('id: history')[1].split('- name:')[0];
  assert.match(step, /if: .*github.ref == 'refs\/heads\/master'/);
  assert.match(step, /branch=master&status=completed&per_page=100/);
  assert.doesNotMatch(step, /--paginate/);
  assert.match(benchmarks, /BENCH_RECOVERY: .*steps.history.outputs.recovery/);
});

test('only real publishing runtime dispatches get the exact marker used by the retry filter', () => {
  const name = workflow('benchmarks').split('run-name:')[1].split(/\r?\n\r?\n/)[0];
  assert.ok(name.includes("github.event_name == 'workflow_dispatch'"));
  const markers = ["inputs.job == 'dry' && 'Benchmarks (dry)'", "!inputs.publish && 'Benchmarks (no-publish)'",
    "inputs.reason == 'dotnet-runtime' && 'Benchmarks (dotnet-runtime)') || ''"];
  let tail = name;
  for (const marker of markers) {
    assert.ok(tail.includes(marker));
    tail = tail.slice(tail.indexOf(marker) + marker.length);
  }
  const triggers = workflow('benchmark-triggers');
  assert.match(triggers, /event=workflow_dispatch -f status=completed/);
  assert.ok(triggers.includes('.conclusion != "cancelled" and .display_title == "Benchmarks (dotnet-runtime)"'));
});
