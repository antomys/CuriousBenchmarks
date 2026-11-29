#!/usr/bin/env node
// From the repository root: node scripts/affected-suites.mjs --packages "Jil,LinqKit"
// Read literal MSBuild references; never restore, build or evaluate a project. Conditions
// are deliberately not evaluated: a reference on any leg makes that suite a candidate.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { discoverSuites } from './plan-benchmarks.mjs';

const packageName = /^[A-Za-z0-9._-]+$/;
const readXml = file => fs.readFileSync(file, 'utf8').replace(/<!--[\s\S]*?-->/g, '');

function* files(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === '.git') continue;
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* files(file);
    else yield file;
  }
}

function references(file) {
  const packages = [], links = [];
  for (const tag of readXml(file).matchAll(/<(PackageReference|ProjectReference|Import)\b((?:[^>"']|"[^"]*"|'[^']*')*)>/gi)) {
    const kind = tag[1].toLowerCase();
    const attrs = new Map([...tag[2].matchAll(/([^\s=]+)\s*=\s*(["'])(.*?)\2/gs)].map(m => [m[1].toLowerCase(), m[3]]));
    if (kind === 'import' && (!attrs.has('project') || attrs.has('sdk'))) throw new Error('Unresolved Import in ' + file);
    const items = kind === 'import' ? [attrs.get('project')] : (attrs.get('include') ?? '').split(';').filter(Boolean);
    for (const raw of items) {
      const item = raw.trim();
      if (kind === 'packagereference') {
        if (!packageName.test(item)) throw new Error('Non-literal PackageReference in ' + file);
        packages.push(item.toLowerCase());
      } else {
        // MSBuildThisFileDirectory denotes the importing file's directory, including its separator.
        const rel = item.replace(/^\$\(MSBuildThisFileDirectory\)/i, '').replaceAll('\\', '/');
        if (!rel || /[$%@*?;:&]/.test(rel) || path.isAbsolute(rel)) throw new Error('Non-literal reference in ' + file);
        links.push(path.resolve(path.dirname(file), rel));
      }
    }
  }
  return { packages, links };
}

function affected(root, names) {
  if (!names || names.some(n => !packageName.test(n))) return 'all';
  const wanted = new Set(names.map(n => n.toLowerCase()));
  const cache = new Map();
  function refs(file) {
    if (!cache.has(file)) {
      const rel = path.relative(root, fs.realpathSync(file));
      if (rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) throw new Error('Reference outside repository');
      cache.set(file, references(file));
    }
    return cache.get(file);
  }
  function collect(file, found, seen = new Set()) {
    if (seen.has(file)) return;
    seen.add(file);
    const { packages, links } = refs(file);
    for (const p of packages) if (wanted.has(p)) found.add(p);
    for (const link of links) collect(link, found, seen);
  }

  const tests = new Set(), production = new Set();
  for (const file of files(root)) {
    const rel = path.relative(root, file).split(path.sep).join('/');
    if (/\/Directory\.Build\.(props|targets)$/i.test(rel)) return 'all';
    if (path.basename(file) === 'Directory.Packages.props' && /<GlobalPackageReference\b/i.test(readXml(file))) return 'all';
    if (/^src\/.*\.[^/\.]*proj$/i.test(rel)) {
      const found = rel.startsWith('src/test/') ? tests : production;
      for (const p of refs(file).packages) if (wanted.has(p)) found.add(p);
    }
  }
  const global = new Set();
  for (const name of ['Directory.Build.props', 'Directory.Build.targets']) {
    const file = path.join(root, name);
    if (fs.existsSync(file)) collect(file, global);
  }
  if (global.size) return 'all';

  const suites = discoverSuites(root), resolved = new Set();
  const hits = suites.filter(s => {
    const found = new Set();
    collect(path.join(root, 'src/main', s, s + '.csproj'), found);
    for (const p of found) resolved.add(p);
    return found.size > 0;
  });
  // An unresolved name could be indirect. Only a confirmed test-only reference is safe to skip.
  for (const p of wanted) if (!resolved.has(p) && (!tests.has(p) || production.has(p))) return 'all';
  return hits.length === suites.length ? 'all' : hits.join(',');
}

const { values } = parseArgs({ options: { packages: { type: 'string' } } });
try {
  console.log('suites=' + affected(process.cwd(), values.packages?.split(',')));
} catch (error) {
  console.error('Could not resolve affected suites: ' + error.message);
  console.log('suites=all');
}
