#!/usr/bin/env node
// Compare the release index with actual benchmark coverage (not the SDK pin).
// node scripts/check-dotnet-releases.mjs [--index-file releases-index.json] [--data docs/data]
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { ALL_TFMS } from './plan-benchmarks.mjs';
import { isSmokeJob, loadRunFile } from './ingest.mjs';

const urls = ['https://builds.dotnet.microsoft.com', 'https://dotnetcli.blob.core.windows.net']
  .map(host => host + '/dotnet/release-metadata/releases-index.json');

async function fetchIndex() {
  for (const url of urls) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      return await response.json();
    } catch (error) { console.error(url + ': ' + error.message); }
  }
  throw new Error('Could not read the .NET release index from either endpoint');
}

function version(text) {
  const m = /^(\d+)\.(\d+)\.(\d+)(?:-([\w-]+(?:\.[\w-]+)*))?(?:\+[\w.-]+)?$/.exec(text);
  if (!m || m[0] !== text) throw new Error('Invalid runtime version: ' + JSON.stringify(text));
  return { text, core: m.slice(1, 4).map(BigInt), pre: m[4]?.split('.') || [] };
}

function compare(a, b) {
  for (let i = 0; i < 3; i++) {
    if (a.core[i] !== b.core[i]) return a.core[i] < b.core[i] ? -1 : 1;
  }
  if (!a.pre.length || !b.pre.length) return Number(!a.pre.length) - Number(!b.pre.length);
  for (let i = 0; i < Math.min(a.pre.length, b.pre.length); i++) {
    const x = a.pre[i], y = b.pre[i];
    if (x === y) continue;
    const nx = /^\d+$/.test(x), ny = /^\d+$/.test(y);
    if (nx !== ny) return nx ? -1 : 1;
    if (nx && BigInt(x) === BigInt(y)) continue;
    return (nx ? BigInt(x) < BigInt(y) : x < y) ? -1 : 1;
  }
  return a.pre.length - b.pre.length;
}

const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));

function measuredGroups(data) {
  const dir = path.join(data, 'runs');
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => f.endsWith('.json')) : [];
  if (!files.length) return readJson(path.join(data, 'latest.json')).groups;
  // A newer sample may have displaced the real measurement in latest.json.
  const groups = [];
  for (const file of files) {
    const run = loadRunFile(path.join(dir, file));
    if (run.sample || run.smoke || run.superseded) continue;
    for (const g of run.groups) {
      if (g.status !== 'failed' && g.rows.some(r => Number.isFinite(r.mean))) {
        groups.push({ tfm: g.tfm, runtime: g.runtime, sample: g.sample, smoke: g.smoke, job: g.job ?? run.job });
      }
    }
  }
  return groups;
}

function check(index, groups) {
  const channels = index['releases-index'];
  if (!Array.isArray(channels) || !Array.isArray(groups)) throw new Error('Expected releases-index and groups arrays');
  const reasons = [];
  let releaseDate = '';
  for (const tfm of ALL_TFMS) {
    const channel = tfm.slice(3);
    const release = channels.find(c => c['channel-version'] === channel);
    if (!release) throw new Error('No release index entry for ' + tfm);
    const target = version(release['latest-runtime']);
    let highest;
    for (const g of groups) {
      if (g.tfm !== tfm || g.sample || g.smoke || isSmokeJob(g.job) || !g.runtime) continue;
      // In BDN's '.NET X.Y.Z (product, build)' the product may carry an RC suffix
      // absent from the display version. The manifest fallback is a bare version.
      const display = version(g.runtime.replace(/^\.NET\s+/, '').split(/\s+/)[0]);
      const product = /\(([^,\s)]+),/.exec(g.runtime)?.[1];
      const recorded = product?.startsWith(display.text + '-') ? version(product) : display;
      if (!recorded.text.startsWith(channel + '.')) continue;
      if (!highest || compare(recorded, highest) > 0) highest = recorded;
    }
    if (highest && compare(target, highest) <= 0) continue;
    const date = release['latest-release-date'];
    if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
        !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date) {
      throw new Error('Invalid latest-release-date for ' + channel + ': ' + JSON.stringify(date));
    }
    if (date > releaseDate) releaseDate = date;
    if (!highest) reasons.push(tfm + ': no real measurement for runtime ' + target.text);
    else reasons.push(tfm + ': ' + target.text + ' newer than ' + highest.text);
  }
  const highestMajor = Math.max(...ALL_TFMS.map(tfm => Number(tfm.slice(3).split('.')[0])));
  const uncovered = channels.filter(c => ['active', 'maintenance'].includes(c['support-phase']))
    .map(c => c['channel-version']).filter(c => /^\d+\.\d+$/.test(c) && Number(c.split('.')[0]) > highestMajor);
  return { dispatch: !!reasons.length, reason: reasons.join('; ') || 'Covered runtimes are up to date',
    release_date: releaseDate, new_channels: [...new Set(uncovered)].join(',') };
}

try {
  const { values } = parseArgs({ options: { 'index-file': { type: 'string' }, data: { type: 'string', default: 'docs/data' } } });
  const index = values['index-file'] ? readJson(values['index-file']) : await fetchIndex();
  const result = check(index, measuredGroups(values.data));
  if (process.env.GITHUB_OUTPUT) {
    fs.appendFileSync(process.env.GITHUB_OUTPUT, Object.entries(result).map(([k, v]) => k + '=' + v + '\n').join(''));
  }
  console.log(JSON.stringify(result));
} catch (error) { console.error(error.message); process.exitCode = 1; }
