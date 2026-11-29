#!/usr/bin/env node
// From the repository root: node scripts/affected-suites.mjs --packages "Jil,LinqKit"
// Read literal MSBuild references; never restore, build or evaluate a project. Conditions
// are deliberately not evaluated: a reference on any leg makes that suite a candidate.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { discoverSuites } from './plan-benchmarks.mjs';

function references(file) {
  const xml = fs.readFileSync(file, 'utf8').replace(/<!--[\s\S]*?-->/g, '');
  const packages = [], projects = [];
  for (const tag of xml.matchAll(/<(PackageReference|ProjectReference)\b((?:[^>"']|"[^"]*"|'[^']*')*)>/gi)) {
    for (const attr of tag[2].matchAll(/([^\s=]+)\s*=\s*(["'])(.*?)\2/gs)) {
      if (attr[1].toLowerCase() !== 'include') continue;
      for (const item of attr[3].split(';').map(s => s.trim())) {
        if (tag[1].toLowerCase() === 'packagereference') {
          if (!/^[A-Za-z0-9._-]+$/.test(item)) throw new Error('Non-literal PackageReference in ' + file);
          packages.push(item.toLowerCase());
        } else {
          projects.push(path.resolve(path.dirname(file), item.replaceAll('\\', '/')));
        }
      }
    }
  }
  return { packages, projects };
}

function affected(root, names) {
  if (!names || names.some(n => !/^[A-Za-z0-9._-]+$/.test(n))) return 'all';
  const wanted = new Set(names.map(n => n.toLowerCase()));
  const suites = discoverSuites(root);
  if (!suites.length) throw new Error('No benchmark suites found');
  const cache = new Map();
  function usesPackage(file, seen) {
    if (seen.has(file)) return false;
    seen.add(file);
    const rel = path.relative(root, file).split(path.sep).join('/');
    if (rel.startsWith('../') || path.isAbsolute(rel)) throw new Error('Project reference outside repository');
    if (rel.startsWith('src/test/')) return false;
    if (!cache.has(file)) cache.set(file, references(file));
    const { packages, projects } = cache.get(file);
    return packages.some(p => wanted.has(p)) || projects.some(p => usesPackage(p, seen));
  }
  for (const name of ['Directory.Build.props', 'Directory.Build.targets']) {
    const file = path.join(root, name);
    if (fs.existsSync(file) && usesPackage(file, new Set())) return 'all';
  }
  const hits = suites.filter(s => usesPackage(path.join(root, 'src/main', s, s + '.csproj'), new Set()));
  return hits.length === suites.length ? 'all' : hits.join(',');
}

try {
  const { values } = parseArgs({ options: { packages: { type: 'string' } } });
  console.log('suites=' + affected(process.cwd(), values.packages?.split(',')));
} catch (error) { console.error(error.message); process.exitCode = 1; }
