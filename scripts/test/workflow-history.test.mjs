import { test } from 'node:test';
import assert from 'node:assert/strict';
import { selectHistory } from '../workflow-history.mjs';

// Two out-of-order API pages, with the current run (including a possible rerun), an active run,
// an off-branch cancellation, a failed dispatch and a push on history that has since diverged.
const run = (id, extra = {}) => ({ id, head_sha: 'sha' + id, head_branch: 'master', event: 'push',
  created_at: '2026-01-0' + id + 'T00:00:00Z', conclusion: 'success', status: 'completed', ...extra });
const cancelled = { conclusion: 'cancelled' };
const pages = [{ workflow_runs: [run(7, { head_branch: 'topic', ...cancelled }), run(8),
  run(6, { status: 'in_progress', conclusion: null }), run(2, cancelled)] },
  { workflow_runs: [run(1), run(3), run(4, { event: 'workflow_dispatch', conclusion: 'failure' })] }];
const select = (mode, history = pages, ancestors = ['sha1', 'sha4', 'before']) =>
  selectHistory(history, mode, '8', sha => ancestors.includes(sha), 'before');

test('benchmark push prefers the latest completed head, then before, never an older run', () => {
  assert.deepEqual(select('benchmarks'), { recovery: false, base: 'sha4' });
  assert.equal(select('benchmarks', pages, ['sha1', 'before']).base, 'before');
  assert.equal(select('benchmarks', pages, ['sha1']).base, '');
  assert.equal(select('benchmarks', []).base, 'before');
});

test('a new cancellation forces recovery even if there is no previous completion', () => {
  const lost = { workflow_runs: [run(5, cancelled)] };
  for (const history of [[...pages, lost], [lost]]) {
    assert.deepEqual(select('benchmarks', history), { recovery: true, base: '' });
  }
});

test('CI skips cancelled, dispatch and diverged runs until it finds an ancestral push', () => {
  assert.equal(select('ci').base, 'sha1');
  assert.equal(select('ci', pages, ['sha1', 'sha3']).base, 'sha3');
  assert.equal(select('ci', pages, ['before', 'sha2', 'sha4', 'sha6', 'sha7', 'sha8']).base, '');
});
