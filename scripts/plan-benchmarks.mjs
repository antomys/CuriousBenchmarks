#!/usr/bin/env node
// Plans the benchmark matrix for .github/workflows/benchmarks.yml.
//
// A "suite" is every project src/main/Benchmarks.*/Benchmarks.*.csproj that declares
// <OutputType>Exe</OutputType> (see the shared build contract). Libraries such as
// Benchmarks.Common and Benchmarks.Serializers are skipped automatically.
//
// Usage:
//   node scripts/plan-benchmarks.mjs [--suites "Enum,String"] [--os all|ubuntu-latest|...]
//                                    [--tfms both|net10.0|net11.0] [--job short] [--scope all|empty|Suite1,Suite2]
// --scope (env BENCH_SCOPE) is the affected-suites.mjs selection of a push: when set it replaces --suites.
// "all" plans every suite, "empty" plans nothing (legs=0, empty=true: the workflow skips every leg and
// ingest/commit/pages and prints a notice). Without a scope, empty --suites keeps meaning "all suites".
// Writes GitHub step outputs when GITHUB_OUTPUT is set and always prints a JSON plan.
// The "plan" output ({suites, tfms, oses, job}) is passed to scripts/ingest.mjs --plan.
// Dependency-free: Node.js >= 18 built-ins only.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ALL_OS = ['ubuntu-latest', 'macos-latest', 'windows-latest'];
export const ALL_TFMS = ['net10.0', 'net11.0'];
const JOBS = ['dry', 'short', 'medium'];

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const key = a.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) out[key] = 'true';
    else { out[key] = next; i++; }
  }
  return out;
}

export function discoverSuites(root = ROOT) {
  const mainDir = path.join(root, 'src', 'main');
  return fs.readdirSync(mainDir, { withFileTypes: true })
    .filter(d => d.isDirectory() && d.name.startsWith('Benchmarks.'))
    .map(d => d.name)
    .filter(name => {
      const csproj = path.join(mainDir, name, name + '.csproj');
      if (!fs.existsSync(csproj)) return false;
      return /<OutputType>\s*Exe\s*<\/OutputType>/i.test(fs.readFileSync(csproj, 'utf8'));
    })
    .sort();
}

function tokens(value) {
  return String(value ?? '').split(/[\s,;]+/).map(t => t.trim()).filter(Boolean);
}

export function resolveScope(all, scope) {
  const value = String(scope ?? '').trim();
  if (value === '') return null;
  if (value.toLowerCase() === 'empty') return [];
  return filterSuites(all, value);
}

export function filterSuites(all, filter) {
  const toks = tokens(filter);
  if (toks.length === 0 || toks.some(t => t === '*' || t.toLowerCase() === 'all')) return all;
  const picked = new Set();
  const unknown = [];
  for (const tok of toks) {
    const norm = tok.toLowerCase().replace(/^benchmarks\./, '');
    const re = norm.includes('*')
      ? new RegExp('^' + norm.replace(/[.+?^$\{}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$')
      : null;
    const hits = all.filter(s => {
      const short = s.toLowerCase().replace(/^benchmarks\./, '');
      return re ? re.test(short) : short === norm;
    });
    if (hits.length === 0) unknown.push(tok);
    hits.forEach(h => picked.add(h));
  }
  if (unknown.length) {
    throw new Error('Unknown suite(s): ' + unknown.join(', ') + '. Available: ' + all.join(', '));
  }
  return all.filter(s => picked.has(s));
}

function pickList(value, all, allWords) {
  const toks = tokens(value);
  if (toks.length === 0 || toks.some(t => allWords.includes(t.toLowerCase()))) return all;
  const bad = toks.filter(t => !all.includes(t));
  if (bad.length) throw new Error('Unknown value(s): ' + bad.join(', ') + '. Allowed: ' + all.join(', '));
  return all.filter(v => toks.includes(v));
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const discovered = discoverSuites();
  if (discovered.length === 0) throw new Error('No benchmark suites found under src/main.');
  const runtime = (args.reason ?? process.env.BENCH_REASON) === 'dotnet-runtime';
  const fullMatrix = runtime || process.env.BENCH_RECOVERY === 'true';
  if (fullMatrix) console.error('::notice::Planning every suite, OS and TFM for ' + (runtime ? 'a .NET runtime release.' : 'benchmark recovery.'));
  const scoped = fullMatrix ? discovered : resolveScope(discovered, args.scope ?? process.env.BENCH_SCOPE ?? '');
  const suites = scoped ?? filterSuites(discovered, args.suites ?? process.env.BENCH_SUITES ?? '');
  const empty = suites.length === 0;
  const oses = fullMatrix ? ALL_OS : pickList(args.os ?? process.env.BENCH_OS ?? '', ALL_OS, ['all', '*']);
  const tfms = fullMatrix ? ALL_TFMS : pickList(args.tfms ?? process.env.BENCH_TFMS ?? '', ALL_TFMS, ['both', 'all', '*']);
  const job = (args.job ?? process.env.BENCH_JOB ?? 'short') || 'short';
  if (!JOBS.includes(job)) throw new Error('Unknown job "' + job + '". Allowed: ' + JOBS.join(', '));

  const plan = {
    suites, tfms, job,
    'run-ubuntu': !empty && oses.includes('ubuntu-latest'),
    'run-macos': !empty && oses.includes('macos-latest'),
    'run-windows': !empty && oses.includes('windows-latest'),
    empty,
    legs: suites.length * tfms.length * oses.length,
  };
  // The planned matrix for scripts/ingest.mjs --plan: legs without an artifact become "missing" failures.
  plan.plan = { suites, tfms, oses: oses.map(o => o.replace(/-latest$/, '')), job };
  if (process.env.GITHUB_OUTPUT) {
    const lines = Object.entries(plan).map(([k, v]) => k + '=' + (typeof v === 'string' ? v : JSON.stringify(v)));
    fs.appendFileSync(process.env.GITHUB_OUTPUT, lines.join('\n') + '\n');
  }
  if (empty) console.error('::notice::No benchmark suite is affected by this push; skipping all benchmark legs, ingest, commit and Pages.');
  if (process.env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,
      '### Benchmark plan\n\n' +
      '- Job: **' + job + '**\n- Suites (' + suites.length + '): ' + suites.map(s => '`' + s + '`').join(', ') + '\n' +
      (empty ? '- **No suite is affected: no legs run and nothing is ingested, committed or deployed.**\n' : '') +
      '- Target frameworks: ' + tfms.join(', ') + '\n- Runners: ' + oses.join(', ') + '\n- Legs: ' + plan.legs + '\n');
  }
  console.log(JSON.stringify(plan, null, 2));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(); } catch (e) { console.error('::error::' + e.message); process.exit(1); }
}
