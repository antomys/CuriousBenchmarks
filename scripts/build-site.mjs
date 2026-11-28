#!/usr/bin/env node
// Assembles the GitHub Pages artifact: site/ + docs/data -> <out>/ and <out>/data/.
// Usage: node scripts/build-site.mjs [--out _site]
// Dependency-free: Node.js >= 18 built-ins only.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const outArg = argv.includes('--out') ? argv[argv.indexOf('--out') + 1] : '_site';
const out = path.resolve(ROOT, outArg);

fs.rmSync(out, { recursive: true, force: true });
fs.cpSync(path.join(ROOT, 'site'), out, { recursive: true });
const data = path.join(ROOT, 'docs', 'data');
if (fs.existsSync(data)) {
  fs.cpSync(data, path.join(out, 'data'), { recursive: true, filter: src => !src.endsWith('.md') });
}
fs.writeFileSync(path.join(out, '.nojekyll'), '');

let files = 0, bytes = 0;
(function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p); else { files++; bytes += fs.statSync(p).size; }
  }
})(out);
console.log('Site assembled in ' + path.relative(ROOT, out) + ': ' + files + ' files, ' + (bytes / 1024).toFixed(1) + ' KiB');
