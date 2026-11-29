// Analyze one benchmark history page or paginated CI history on master.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ignoredDispatches = new Set(['Benchmarks (dry)', 'Benchmarks (no-publish)']);

export function selectHistory(history, mode, createdAt, isAncestor, before) {
  if (!['ci', 'benchmarks'].includes(mode)) throw new Error('Unknown workflow');
  const cutoff = Date.parse(createdAt);
  if (!Number.isFinite(cutoff)) throw new Error('Missing current run creation time');
  const pages = Array.isArray(history) ? history : [history];
  const runs = pages.flatMap(page => {
    if (!Array.isArray(page.workflow_runs)) throw new Error('Missing workflow runs');
    return page.workflow_runs;
  }).filter(r => r.head_branch === 'master' && Date.parse(r.created_at) < cutoff && r.status === 'completed' &&
    (r.event === 'push' || (mode === 'benchmarks' && r.event === 'workflow_dispatch' && !ignoredDispatches.has(r.display_title))))
    .sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id - a.id);
  if (mode === 'ci') {
    // CI may search older ancestral pushes: the diff includes everything since that success.
    const run = runs.find(r => r.conclusion === 'success' && isAncestor(r.head_sha));
    return { base: run?.head_sha ?? '' };
  }
  // A failure cannot clear a cancellation. The next eligible success will have planned the full matrix.
  const lastDecision = runs.find(r => r.conclusion === 'success' || r.conclusion === 'cancelled');
  if (lastDecision?.conclusion === 'cancelled') return { recovery: true, base: '' };
  // Unlike CI, never reach past the newest eligible completion for a benchmark diff base.
  const latest = runs[0];
  const success = latest?.conclusion === 'success';
  const base = [success && latest.head_sha, before].find(sha => sha && isAncestor(sha));
  return { recovery: !success && !base, base: base ?? '' };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const isAncestor = sha => /^[0-9a-f]{40}$/.test(sha) && spawnSync('git',
    ['merge-base', '--is-ancestor', sha, process.env.GITHUB_SHA], { stdio: 'ignore' }).status === 0;
  const result = selectHistory(JSON.parse(fs.readFileSync(0, 'utf8')), process.argv[2],
    process.argv[3], isAncestor, process.env.BEFORE);
  if (result.recovery) console.error('::notice::Benchmark history requires a full matrix on master.');
  for (const [key, value] of Object.entries(result)) console.log(key + '=' + value);
}
