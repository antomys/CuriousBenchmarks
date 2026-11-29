#!/usr/bin/env node
// Assembles the GitHub Pages artifact: site/ + docs/data -> <out>/ and <out>/data/, plus the generated
// <out>/data/catalog.json (readable names, summaries and code snippets of every [Benchmark] method, parsed from
// src/main by scripts/benchmark-catalog.mjs).
// Usage: node scripts/build-site.mjs [--out _site] [--data <dir>]
//   --data  use another history store instead of docs/data (e.g. a temporary multi-OS fixture for a local preview)
//
// <out> is deleted and recreated, so it fails closed unless it is a dedicated build directory:
//   * a direct child of the canonical repository root whose name starts with "_" (default: _site), or
//   * a sub-directory of the canonical OS temp directory (not the temp directory itself).
// Containment is decided on canonical paths only (realpath of the deepest existing ancestor plus the
// not-yet-existing tail); there is no lexical fallback. Every existing component of the requested path is
// lstat'ed and any symbolic link or junction is refused, except inside the path of the allowed base itself
// (e.g. macOS /var -> /private/var above the temp directory). The repository root, its parents, site/,
// docs/ and anything that contains them are refused as well.
//
// The source trees (site/ and docs/data/) must consist of plain directories and regular files only: both are
// walked with lstat BEFORE anything is deleted or written, and any symbolic link, junction or special file
// (FIFO, socket, device) anywhere in them aborts the build. A copied link could otherwise make a later write
// (e.g. the .nojekyll marker) land outside <out>. Files are copied one by one (lstat, then exclusive create),
// never through a link, and the result is verified (only regular files and directories, same set of files,
// same sizes and SHA-256). The .nojekyll marker is created with an exclusive, non-following open ('wx').
// Dependency-free: Node.js >= 18 built-ins only.

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildCatalog, catalogJson } from './benchmark-catalog.mjs';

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

const kindOf = st => (st.isSymbolicLink() ? 'a symbolic link or junction' : st.isFIFO() ? 'a FIFO' : st.isSocket() ? 'a socket'
  : st.isCharacterDevice() || st.isBlockDevice() ? 'a device' : 'not a regular file or directory');

/**
 * Walks a source tree with lstat and throws on any symbolic link, junction or special file (the root included).
 * Returns the relative paths of its regular files and directories (POSIX separators), each with its lstat.
 */
export function scanSourceTree(dir, label = dir) {
  const st = lstatOrNull(dir);
  if (!st) throw new Error('source tree ' + label + ' does not exist');
  const parent = lstatOrNull(path.dirname(path.resolve(dir)));
  if (parent && parent.isSymbolicLink()) throw new Error('refusing source tree ' + label + ': its parent directory is a symbolic link or junction');
  if (!st.isDirectory() || st.isSymbolicLink()) throw new Error('refusing source tree ' + label + ': it is ' + (st.isSymbolicLink() ? 'a symbolic link or junction' : 'not a directory'));
  const entries = [];
  (function walk(d, rel) {
    for (const name of fs.readdirSync(d).sort()) {
      const p = path.join(d, name), r = rel ? rel + '/' + name : name;
      const s = fs.lstatSync(p);
      if (s.isSymbolicLink() || !(s.isDirectory() || s.isFile())) throw new Error('refusing to build the site: ' + label + '/' + r + ' is ' + kindOf(s));
      entries.push({ rel: r, dir: s.isDirectory(), size: s.size });
      if (s.isDirectory()) walk(p, r);
    }
  })(dir, '');
  return entries;
}

const sha256 = f => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');

/** Copies the scanned entries (already filtered) from src to dst without following links, then verifies them. */
function copyEntries(src, dst, entries, label) {
  const expected = new Map();
  for (const e of entries) {
    const from = path.join(src, ...e.rel.split('/')), to = path.join(dst, ...e.rel.split('/'));
    const s = fs.lstatSync(from); // re-checked right before the copy
    if (e.dir) {
      if (!s.isDirectory() || s.isSymbolicLink()) throw new Error('refusing to build the site: ' + label + '/' + e.rel + ' changed while copying');
      fs.mkdirSync(to); // fails if anything exists there
    } else {
      if (!s.isFile() || s.isSymbolicLink()) throw new Error('refusing to build the site: ' + label + '/' + e.rel + ' is ' + kindOf(s));
      fs.copyFileSync(from, to, fs.constants.COPYFILE_EXCL);
      expected.set(e.rel, { size: s.size, hash: sha256(from) });
    }
  }
  return expected;
}

/**
 * Assembles <out> (already validated with resolveOut) from siteDir and dataDir (-> <out>/data).
 * Both source trees are scanned completely before <out> is touched.
 */
export function buildSite({ out, siteDir = path.join(ROOT, 'site'), dataDir = path.join(ROOT, 'docs', 'data'), srcDir = path.join(ROOT, 'src', 'main') }) {
  const siteEntries = scanSourceTree(siteDir, 'site');
  if (siteEntries.some(e => e.rel === '.nojekyll' || e.rel === 'data')) throw new Error('refusing to build the site: site/ must not contain .nojekyll or data (both are generated)');
  const dataSt = lstatOrNull(dataDir);
  // sources/ (the immutable source records) is not needed by the dashboard; runs/ carries the same data.
  const keepData = e => !e.rel.endsWith('.md') && e.rel !== 'sources' && !e.rel.startsWith('sources/');
  const dataEntries = dataSt ? scanSourceTree(dataDir, 'docs/data').filter(keepData) : [];
  if (dataEntries.some(e => e.rel === 'catalog.json')) throw new Error('refusing to build the site: the data directory must not contain catalog.json (it is generated)');
  // Generated before <out> is touched, so a parse failure leaves the previous build in place.
  let catalog = null; // a catalog problem degrades the dashboard to plain labels; it never fails the build
  try { catalog = lstatOrNull(srcDir) ? catalogJson(buildCatalog(srcDir, 'src/main')) : null; } catch (e) { console.error('warning: benchmark catalog skipped: ' + e.message); }

  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  const outSt = fs.lstatSync(out);
  if (outSt.isSymbolicLink() || !outSt.isDirectory()) throw new Error('refusing --out ' + out + ': it is not a plain directory');
  const expected = copyEntries(siteDir, out, siteEntries, 'site');
  if (dataSt) {
    fs.mkdirSync(path.join(out, 'data'));
    for (const [rel, v] of copyEntries(dataDir, path.join(out, 'data'), dataEntries, 'docs/data')) expected.set('data/' + rel, v);
  }
  if (catalog !== null) {
    if (!dataSt) fs.mkdirSync(path.join(out, 'data'));
    const file = path.join(out, 'data', 'catalog.json');
    fs.writeFileSync(file, catalog, { flag: 'wx' });
    const buf = Buffer.from(catalog, 'utf8');
    expected.set('data/catalog.json', { size: buf.length, hash: crypto.createHash('sha256').update(buf).digest('hex') });
  }
  const marker = path.join(out, '.nojekyll');
  if (lstatOrNull(marker)) throw new Error('refusing to build the site: ' + marker + ' already exists');
  fs.closeSync(fs.openSync(marker, 'wx')); // O_CREAT|O_EXCL: never follows or truncates an existing path
  expected.set('.nojekyll', { size: 0, hash: crypto.createHash('sha256').digest('hex') });

  // Verify: only plain directories and regular files, exactly the expected files with the expected content.
  let files = 0, bytes = 0;
  for (const e of scanSourceTree(out, out)) {
    if (e.dir) continue;
    const want = expected.get(e.rel);
    if (!want) throw new Error('site verification failed: unexpected file ' + e.rel);
    if (want.size !== e.size || want.hash !== sha256(path.join(out, ...e.rel.split('/')))) throw new Error('site verification failed: ' + e.rel + ' differs from its source');
    files++; bytes += e.size;
  }
  if (files !== expected.size) throw new Error('site verification failed: ' + (expected.size - files) + ' file(s) missing');
  return { out, files, bytes };
}

function main() {
  const argv = process.argv.slice(2);
  const outArg = argv.includes('--out') ? argv[argv.indexOf('--out') + 1] : '_site';
  const out = resolveOut(outArg);
  let dataDir;
  if (argv.includes('--data')) {
    const d = argv[argv.indexOf('--data') + 1];
    if (!d) throw new Error('--data needs a directory');
    dataDir = path.resolve(d);
    const st = lstatOrNull(dataDir);
    if (!st || !st.isDirectory()) throw new Error('--data ' + dataDir + ' is not a directory');
    if (!lstatOrNull(path.join(dataDir, 'index.json'))) throw new Error('--data ' + dataDir + ' has no index.json');
    if (inside(dataDir, out) || same(dataDir, out) || inside(out, dataDir)) throw new Error('--data must not overlap --out');
  }
  const { files, bytes } = buildSite(dataDir ? { out, dataDir } : { out });
  console.log('Site assembled in ' + out + ': ' + files + ' files, ' + (bytes / 1024).toFixed(1) + ' KiB' + (dataDir ? ' (data from ' + dataDir + ')' : ''));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(); } catch (e) { console.error('::error::' + e.message); process.exit(1); }
}
