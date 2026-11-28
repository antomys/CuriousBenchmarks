#!/usr/bin/env node
// Verifies the BenchmarkDotNet output of one CI leg. BenchmarkDotNet can exit with code 0 even
// when individual benchmark cases failed (exception in a case, process crash, validation error),
// so the leg checks the produced JSON instead of trusting the exit code.
//
// Fails (exit 1) when
//   * no *-report-full-compressed.json exists below --artifacts, or a report cannot be parsed,
//   * a report contains no benchmark cases, or
//   * any case has no statistics (Statistics missing/null or a non-finite Mean).
//
// Usage: node scripts/verify-bdn.mjs --artifacts <BenchmarkDotNet artifacts dir> [--out verify.json]
// Dependency-free: Node.js >= 18 built-ins only.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readJsonLenient } from './ingest.mjs';

export function findReports(dir) {
  const acc = [];
  (function walk(d) {
    if (!fs.existsSync(d)) return;
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('-report-full-compressed.json')) acc.push(p);
    }
  })(dir);
  return acc.sort();
}

/** Returns { ok, reports, cases, problems[] } for an artifacts directory. */
export function verifyArtifacts(dir) {
  const problems = [];
  const reports = findReports(dir);
  let cases = 0;
  if (!reports.length) problems.push('no *-report-full-compressed.json was produced below ' + dir);
  for (const file of reports) {
    const name = path.basename(file);
    let json;
    try { json = readJsonLenient(file); } catch (e) { problems.push(name + ': cannot parse: ' + e.message); continue; }
    const list = Array.isArray(json && json.Benchmarks) ? json.Benchmarks : [];
    if (!list.length) { problems.push(name + ': report contains no benchmark cases'); continue; }
    for (const b of list) {
      cases++;
      const s = b && b.Statistics;
      const mean = s && s.Mean;
      if (!s || typeof mean !== 'number' || !Number.isFinite(mean)) {
        problems.push(name + ': no statistics for ' + ((b && (b.FullName || b.DisplayInfo)) || '(unnamed case)'));
      }
    }
  }
  return { ok: problems.length === 0, reports: reports.length, cases, problems };
}

function main() {
  const argv = process.argv.slice(2);
  const arg = k => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : undefined);
  const dir = arg('--artifacts');
  if (!dir) { console.error('usage: verify-bdn.mjs --artifacts <dir> [--out verify.json]'); process.exit(2); }
  const res = verifyArtifacts(path.resolve(dir));
  if (arg('--out')) fs.writeFileSync(arg('--out'), JSON.stringify(res, null, 2) + '\n');
  for (const p of res.problems.slice(0, 50)) console.log('::error::' + p.replace(/\r?\n/g, ' '));
  if (res.problems.length > 50) console.log('::error::... and ' + (res.problems.length - 50) + ' more problem(s)');
  console.log('verify-bdn: ' + res.reports + ' report(s), ' + res.cases + ' case(s), ' + res.problems.length + ' problem(s)');
  process.exit(res.ok ? 0 : 1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
