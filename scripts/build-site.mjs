#!/usr/bin/env node
// Assembles the GitHub Pages artifact: site/ + docs/data -> <out>/ and <out>/data/.
// Usage: node scripts/build-site.mjs [--out _site]
//
// <out> is deleted and recreated, so it fails closed unless it is a dedicated build directory:
//   * a direct child of the canonical repository root whose name starts with "_" (default: _site), or
//   * a sub-directory of the canonical OS temp directory (not the temp directory itself).
// Containment is decided on canonical paths only (realpath of the deepest existing ancestor plus the
// not-yet-existing tail); there is no lexical fallback. Every existing component of the requested path is
// lstat'ed and any symbolic link or junction is refused, except inside the path of the allowed base itself
// (e.g. macOS /var -> /private/var above the temp directory). The repository root, its parents, site/,
// docs/ and anything that contains them are refused as well.
// Dependency-free: Node.js >= 18 built-ins only.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const norm = p => { const r = path.resolve(p); return process.platform === 'win32' ? r.toLowerCase() : r; };
const inside = (child, parent) => { const rel = path.relative(norm(parent), norm(child)); return rel !== '' && rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel); };
const same = (a, b) => norm(a) === norm(b);
const sameOrInside = (child, parent) => same(child, parent) || inside(child, parent);
const lstatOrNull = p => { try { return fs.lstatSync(p); } catch (e) { if (e && (e.code === 'ENOENT' || e.code === 'ENOTDIR')) return null; throw e; } };

/** Canonical form of p: realpath of its deepest existing ancestor + the remaining (non-existent) segments. */
export function canonicalPath(p) {
  let cur = path.resolve(p);
  const tail = [];
  for (;;) {
    if (lstatOrNull(cur)) return path.join(fs.realpathSync.native(cur), ...tail);
    const up = path.dirname(cur);
    if (up === cur) throw new Error('no existing ancestor of ' + p);
    tail.unshift(path.basename(cur));
    cur = up;
  }
}

/** Existing components of p (p itself and its ancestors) that are symbolic links or junctions. */
function linkComponents(p) {
  const links = [];
  for (let cur = path.resolve(p); ; cur = path.dirname(cur)) {
    const st = lstatOrNull(cur);
    if (st && st.isSymbolicLink()) links.push(cur); // Node reports Windows junctions as symbolic links too
    if (path.dirname(cur) === cur) return links;
  }
}

/** Returns the canonical output directory or throws when it is not a safe, dedicated build directory. */
export function resolveOut(outArg, root = ROOT, tmpBase = os.tmpdir()) {
  if (typeof outArg !== 'string' || !outArg.trim()) throw new Error('--out needs a directory');
  const lexical = path.resolve(root, outArg);
  const realRoot = fs.realpathSync.native(root);
  const realTmp = fs.realpathSync.native(tmpBase);
  // Links are tolerated only on the allowed bases' own paths (at or above them), never below them.
  const bases = [path.resolve(root), realRoot, path.resolve(tmpBase), realTmp];
  for (const link of linkComponents(lexical)) {
    if (same(link, lexical) || !bases.some(b => sameOrInside(b, link))) {
      throw new Error('refusing --out ' + lexical + ': ' + link + ' is a symbolic link or junction');
    }
  }
  const out = canonicalPath(lexical);
  const protectedDirs = [realRoot, ...['site', 'docs', 'src', 'scripts', '.github', '.git'].map(d => path.join(realRoot, d))];
  for (const p of protectedDirs) {
    if (same(out, p) || inside(p, out)) throw new Error('refusing --out ' + out + ': it is or contains ' + p);
    if (p !== realRoot && inside(out, p)) throw new Error('refusing --out ' + out + ': it is inside ' + p);
  }
  if (inside(realTmp, out) || same(realTmp, out)) throw new Error('refusing --out ' + out + ': it is or contains the temp directory ' + realTmp);
  const isRootChild = same(path.dirname(out), realRoot) && /^_[A-Za-z0-9._-]+$/.test(path.basename(out));
  const isTemp = inside(out, realTmp);
  if (!isRootChild && !isTemp) throw new Error('refusing --out ' + out + ': use a "_name" directory in the repository root (e.g. _site) or a directory under ' + realTmp);
  const st = lstatOrNull(out);
  if (st && st.isSymbolicLink()) throw new Error('refusing --out ' + out + ': it is a symbolic link');
  if (st && !st.isDirectory()) throw new Error('refusing --out ' + out + ': it is not a directory');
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
    // sources/ (the immutable source records) is not needed by the dashboard; runs/ carries the same data.
    const skip = path.join(data, 'sources');
    fs.cpSync(data, path.join(out, 'data'), { recursive: true, filter: src => !src.endsWith('.md') && !sameOrInside(src, skip) });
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
