#!/usr/bin/env node
// Assembles the GitHub Pages artifact: site/ + docs/data -> <out>/ and <out>/data/.
// Usage: node scripts/build-site.mjs [--out _site]
//
// <out> is deleted and recreated, so it fails closed unless it is a dedicated build directory:
//   * a direct child of the repository root whose name starts with "_" (default: _site), or
//   * a sub-directory of the OS temp directory (not the temp directory itself).
// The repository root, its parents, site/, docs/ and anything that contains them are refused.
// Dependency-free: Node.js >= 18 built-ins only.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const norm = p => { const r = path.resolve(p); return process.platform === 'win32' ? r.toLowerCase() : r; };
const real = p => { try { return fs.realpathSync.native(p); } catch { return path.resolve(p); } };
const inside = (child, parent) => { const rel = path.relative(norm(parent), norm(child)); return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel); };
const same = (a, b) => norm(a) === norm(b);

/** Returns the resolved output directory or throws when it is not a safe, dedicated build directory. */
export function resolveOut(outArg, root = ROOT) {
  if (typeof outArg !== 'string' || !outArg.trim()) throw new Error('--out needs a directory');
  const out = path.resolve(root, outArg);
  const protectedDirs = [root, path.join(root, 'site'), path.join(root, 'docs'), path.join(root, 'src'), path.join(root, 'scripts'), path.join(root, '.github'), path.join(root, '.git')];
  for (const p of protectedDirs) {
    if (same(out, p) || inside(p, out)) throw new Error('refusing --out ' + out + ': it is or contains ' + p);
    if (p !== root && inside(out, p)) throw new Error('refusing --out ' + out + ': it is inside ' + p);
  }
  const tmp = real(os.tmpdir());
  const parentReal = real(path.dirname(out));
  const isRootChild = same(path.dirname(out), root) && /^_[A-Za-z0-9._-]+$/.test(path.basename(out));
  const isTemp = inside(path.join(parentReal, path.basename(out)), tmp) || inside(out, os.tmpdir());
  if (!isRootChild && !isTemp) throw new Error('refusing --out ' + out + ': use a "_name" directory in the repository root (e.g. _site) or a directory under ' + os.tmpdir());
  if (fs.existsSync(out) && fs.lstatSync(out).isSymbolicLink()) throw new Error('refusing --out ' + out + ': it is a symbolic link');
  return out;
}

function main() {
  const argv = process.argv.slice(2);
  const outArg = argv.includes('--out') ? argv[argv.indexOf('--out') + 1] : '_site';
  const out = resolveOut(outArg);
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
  console.log('Site assembled in ' + out + ': ' + files + ' files, ' + (bytes / 1024).toFixed(1) + ' KiB');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(); } catch (e) { console.error('::error::' + e.message); process.exit(1); }
}
