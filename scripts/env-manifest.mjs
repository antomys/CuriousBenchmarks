#!/usr/bin/env node
// Writes a small environment manifest next to the BenchmarkDotNet artifacts of one CI leg.
// The manifest lets scripts/ingest.mjs attribute results to (suite, os, tfm) and to the
// workflow run even when BenchmarkDotNet produced no report (build or run failure).
//
// Usage:
//   node scripts/env-manifest.mjs --out <dir>/manifest.json --suite Benchmarks.Enum
//        --os ubuntu --runner ubuntu-latest --tfm net11.0 --job short
//        [--build-status success] [--bench-status failure] [--verify-status success]
// Dependency-free: Node.js >= 18 built-ins only. Runs on Linux, macOS and Windows.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) out[a.slice(2)] = 'true';
    else { out[a.slice(2)] = next; i++; }
  }
  return out;
}

function tryExec(cmd, args) {
  try {
    return execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 60000 }).trim();
  } catch { return null; }
}

function compareVersions(a, b) {
  const pa = a.split(/[.-]/), pb = b.split(/[.-]/);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] ?? '', y = pb[i] ?? '';
    const nx = Number(x), ny = Number(y);
    if (x !== '' && y !== '' && !Number.isNaN(nx) && !Number.isNaN(ny)) { if (nx !== ny) return nx - ny; }
    else if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}

function runtimeFor(tfm) {
  const major = (/^net(\d+)\./.exec(tfm || '') || [])[1];
  const list = tryExec('dotnet', ['--list-runtimes']);
  if (!list || !major) return null;
  const versions = list.split(/\r?\n/)
    .map(l => /^Microsoft\.NETCore\.App\s+(\S+)/.exec(l))
    .filter(Boolean).map(m => m[1])
    .filter(v => v.split('.')[0] === major)
    .sort(compareVersions);
  return versions.length ? versions[versions.length - 1] : null;
}

function cpuModel() {
  const cpus = os.cpus();
  let model = cpus.length ? String(cpus[0].model).trim() : null;
  if ((!model || model === 'unknown') && process.platform === 'darwin') model = tryExec('sysctl', ['-n', 'machdep.cpu.brand_string']);
  return model || null;
}

function countReports(dir) {
  let n = 0;
  const walk = d => {
    if (!fs.existsSync(d)) return;
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('-report-full-compressed.json')) n++;
    }
  };
  walk(dir);
  return n;
}

const args = parseArgs(process.argv.slice(2));
if (!args.out) { console.error('--out is required'); process.exit(2); }
const e = process.env;
const runner = args.runner || null;
const manifest = {
  schema: 1,
  suite: args.suite || null,
  os: args.os || (runner ? runner.replace(/-latest$/, '').replace(/-\d.*$/, '') : process.platform),
  runner,
  runnerOs: e.RUNNER_OS || process.platform,
  arch: String(e.RUNNER_ARCH || process.arch).toLowerCase(),
  tfm: args.tfm || null,
  job: args.job || null,
  status: { build: args['build-status'] || null, bench: args['bench-status'] || null, verify: args['verify-status'] || null },
  reports: countReports(path.dirname(path.resolve(args.out))),
  runtime: runtimeFor(args.tfm),
  sdk: tryExec('dotnet', ['--version']),
  cpu: cpuModel(),
  logicalCores: os.cpus().length,
  memoryGb: Math.round(os.totalmem() / 1024 ** 3 * 10) / 10,
  osRelease: os.release(),
  imageOS: e.ImageOS || null,
  imageVersion: e.ImageVersion || null,
  sha: args.sha || e.GITHUB_SHA || null,
  ref: e.GITHUB_REF || null,
  runId: e.GITHUB_RUN_ID || null,
  runAttempt: e.GITHUB_RUN_ATTEMPT || null,
  workflow: e.GITHUB_WORKFLOW || null,
  repository: e.GITHUB_REPOSITORY || null,
  serverUrl: e.GITHUB_SERVER_URL || null,
  timestamp: new Date().toISOString(),
};
fs.mkdirSync(path.dirname(path.resolve(args.out)), { recursive: true });
fs.writeFileSync(args.out, JSON.stringify(manifest, null, 2) + '\n');
console.log(JSON.stringify(manifest, null, 2));
