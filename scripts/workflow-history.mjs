// Analyze the pages from gh api --paginate --slurp for a single workflow on master.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export function selectHistory(pages, mode, current, isAncestor, before) {
  if (!['ci', 'benchmarks'].includes(mode)) throw new Error('Unknown workflow');
  const runs = pages.flatMap(page => {
    if (!Array.isArray(page.workflow_runs)) throw new Error('Missing workflow runs');
    return page.workflow_runs;
  }).filter(r => r.head_branch === 'master' && String(r.id) !== current && r.status === 'completed' &&
    (mode !== 'ci' || r.event === 'push'))
    .sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id - a.id);
  if (mode === 'ci') {
    const run = runs.find(r => r.conclusion !== 'cancelled' && isAncestor(r.head_sha));
    return { base: run?.head_sha ?? '' };
  }
  // A cancelled run newer than every other completion may have been displaced from the pending slot.
  if (runs[0]?.conclusion === 'cancelled') return { recovery: true, base: '' };
  const base = [runs[0]?.head_sha, before].find(sha => sha && isAncestor(sha));
  return { recovery: false, base: base ?? '' };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const isAncestor = sha => /^[0-9a-f]{40}$/.test(sha) && spawnSync('git',
    ['merge-base', '--is-ancestor', sha, process.env.GITHUB_SHA], { stdio: 'ignore' }).status === 0;
  const result = selectHistory(JSON.parse(fs.readFileSync(0, 'utf8')), process.argv[2],
    process.env.GITHUB_RUN_ID, isAncestor, process.env.BEFORE);
  if (result.recovery) console.error('::notice::Running all suites to recover a cancelled benchmark run on master.');
  for (const [key, value] of Object.entries(result)) console.log(key + '=' + value);
}
