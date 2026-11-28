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
