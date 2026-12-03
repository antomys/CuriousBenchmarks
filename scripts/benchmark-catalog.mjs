#!/usr/bin/env node
// Builds the benchmark catalog the dashboard uses for readable names and the hover/focus cards:
//   { schema, repo, ref, suites: { <suite>: { <class>: { summary?, sourcePath, line, methods: { <method>: entry } } } } }
//   entry = { title, summary?, code, sourcePath, line, serviceName?, serviceCode?, serviceSourcePath?, serviceLine? }
// <suite> is the project directory under src/main (e.g. Benchmarks.Enum), <class> and <method> are the names
// BenchmarkDotNet reports as Type and Method. Missing entries simply degrade to the readable label in the UI.
//
// The C# "parser" is deliberately pragmatic: strings, chars and comments are masked first so brace matching is
// reliable, then classes are found by keyword and members by their header text at the class's own nesting level.
// It does not try to understand C#; it only has to find [Benchmark] methods, their /// <summary> and their bodies.
//
// Usage: node scripts/benchmark-catalog.mjs [--src src/main] [--out <file>]   (prints JSON when --out is omitted)
// Dependency-free: Node.js >= 18 built-ins only.

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const M = createRequire(import.meta.url)(path.join(ROOT, 'site', 'js', 'model.js'));

export const MAX_SNIPPET_LINES = 12;
export const MAX_SUMMARY_CHARS = 220;
const MODIFIERS = new Set(['public', 'private', 'protected', 'internal', 'static', 'async', 'virtual', 'override', 'abstract', 'sealed', 'extern', 'unsafe', 'new', 'partial', 'readonly', 'ref', 'file', 'required']);
const KEYWORDS = new Set(['if', 'for', 'foreach', 'while', 'switch', 'using', 'lock', 'catch', 'return', 'new', 'nameof', 'typeof', 'sizeof', 'default', 'fixed', 'checked', 'unchecked', 'base', 'this', 'await', 'when', 'stackalloc']);

// ------------------------------------------------------------------ lexical masking

const STRING_START = /^[$@]*"/;

/**
 * Returns a copy of src with the contents of comments, strings and char literals replaced by spaces
 * (newlines kept, so offsets and line numbers stay identical). Interpolation holes in $"..." strings stay
 * code, so braces and strings inside them are handled too.
 */
export function maskCSharp(src) {
  const out = src.split('');
  const n = src.length;
  const blank = (a, b) => { for (let k = a; k < b; k++) if (out[k] !== '\n' && out[k] !== '\r') out[k] = ' '; };

  function lineComment(j) { const e = src.indexOf('\n', j); const stop = e < 0 ? n : e; blank(j, stop); return stop; }
  function blockComment(j) { const e = src.indexOf('*/', j + 2); const stop = e < 0 ? n : e + 2; blank(j, stop); return stop; }

  /** j points at the literal's prefix ($, @) or opening quote; returns the index after the literal. */
  function skipString(j) {
    let interpolated = false, verbatim = false;
    while (src[j] === '$' || src[j] === '@') { if (src[j] === '$') interpolated = true; else verbatim = true; j++; }
    let quotes = 0;
    while (src[j + quotes] === '"') quotes++;
    if (quotes >= 3) { // raw string literal: ends at the same run of quotes (holes in raw strings are masked too)
      const end = src.indexOf('"'.repeat(quotes), j + quotes);
      blank(j + quotes, end < 0 ? n : end);
      return end < 0 ? n : end + quotes;
    }
    return stringBody(j + 1, verbatim, interpolated);
  }

  function stringBody(j, verbatim, interpolated) {
    let start = j;
    while (j < n) {
      const c = src[j];
      if (verbatim) { if (c === '"') { if (src[j + 1] === '"') { j += 2; continue; } break; } }
      else { if (c === '\\') { j += 2; continue; } if (c === '"' || c === '\n') break; }
      if (interpolated && c === '{') {
        if (src[j + 1] === '{') { j += 2; continue; }
        blank(start, j + 1); // the hole's braces are masked too: only its code stays
        j = skipCode(j + 1, '}');
        if (src[j - 1] === '}') blank(j - 1, j);
        start = j;
        continue;
      }
      j++;
    }
    blank(start, j);
    return j + 1;
  }

  function skipChar(j) { // 'x', '\n', '\u0041', '\''
    let k = j + 1;
    k += src[k] === '\\' ? 2 : 1;
    while (k < n && k < j + 10 && src[k] !== '\'' && src[k] !== '\n') k++;
    if (src[k] === '\'') { blank(j + 1, k); return k + 1; }
    return j + 1;
  }

  /** Scans code from j up to the closer at depth 0; returns the index after it (or n). */
  function skipCode(j, closer) {
    let depth = 0;
    while (j < n) {
      const c = src[j];
      if (c === '/' && src[j + 1] === '/') { j = lineComment(j); continue; }
      if (c === '/' && src[j + 1] === '*') { j = blockComment(j); continue; }
      if ((c === '"' || c === '$' || c === '@') && STRING_START.test(src.slice(j, j + 4))) { j = skipString(j); continue; }
      if (c === '\'') { j = skipChar(j); continue; }
      if (c === '{' || c === '(' || c === '[') depth++;
      else if (c === '}' || c === ')' || c === ']') { if (depth === 0 && c === closer) return j + 1; depth--; }
      j++;
    }
    return n;
  }

  skipCode(0, null);
  return out.join('');
}

/** Index of the brace/paren/bracket that closes the one at 'open' (in masked text), or -1. */
export function matchBrace(masked, open) {
  const pairs = { '{': '}', '(': ')', '[': ']' };
  const o = masked[open], cl = pairs[o];
  if (!cl) return -1;
  let depth = 0;
  for (let i = open; i < masked.length; i++) {
    const c = masked[i];
    if (c === o) depth++;
    else if (c === cl) { depth--; if (depth === 0) return i; }
  }
  return -1;
}

function lineAt(src, idx) { let l = 1; for (let i = 0; i < idx; i++) if (src.charCodeAt(i) === 10) l++; return l; }

// ------------------------------------------------------------------ doc comments and snippets

function decodeXml(s) {
  return s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
}

/** Plain one-line text of a /// <summary> block (tags removed, crefs kept as their names). */
export function cleanSummary(xml) {
  if (!xml) return '';
  let s = xml
    .replace(/<see\s+(?:cref|langword|href)\s*=\s*"(?:[A-Z]:)?([^"]*)"\s*\/>/g, (m, name) => name.replace(/\{/g, '\u2039').replace(/\}/g, '\u203A'))
    .replace(/<see\s+[^>]*>([\s\S]*?)<\/see>/g, '$1')
    .replace(/<(?:paramref|typeparamref)\s+name\s*=\s*"([^"]*)"\s*\/>/g, '$1')
    .replace(/<\/?para\s*>/g, ' ')
    .replace(/<\/?(?:c|code|b|i|em|strong)\s*>/g, '')
    .replace(/<br\s*\/?>/g, ' ')
    .replace(/<[^>]+>/g, ' ');
  s = decodeXml(s).replace(/\u2039/g, '<').replace(/\u203A/g, '>').replace(/\*\*([^*]+)\*\*/g, '$1').replace(/\s+/g, ' ').trim();
  s = s.replace(/\s+([.,;:)])(?=\s|$)/g, '$1').replace(/\(\s+/g, '(');
  if (s) s = s.charAt(0).toUpperCase() + s.slice(1);
  if (s.length > MAX_SUMMARY_CHARS) {
    const cut = s.slice(0, MAX_SUMMARY_CHARS - 1);
    s = cut.slice(0, Math.max(cut.lastIndexOf(' '), MAX_SUMMARY_CHARS - 40)).replace(/[\s,.;:]+$/, '') + '\u2026';
  }
  return s;
}

/** Inner XML of the /// <summary> directly above the line starting at lineStart (attributes in between are skipped). */
function docSummaryAbove(src, lineStart) {
  const lines = src.slice(0, lineStart).split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  const doc = [];
  for (let k = lines.length - 1; k >= 0; k--) {
    const t = lines[k].trim();
    if (t.startsWith('///')) { doc.unshift(t.replace(/^\/\/\/ ?/, '')); continue; }
    if (doc.length) break;
    if (t === '' || t.startsWith('[') || t.endsWith(']') || t.endsWith(',') || t.startsWith('//')) continue; // attributes, plain comments
    break;
  }
  const m = /<summary>([\s\S]*?)<\/summary>/.exec(doc.join('\n'));
  return m ? m[1] : '';
}

/** Removes the common indentation and blank edges; caps at maxLines with an indented ellipsis line. */
export function dedent(code, maxLines = MAX_SNIPPET_LINES) {
  let lines = code.replace(/\t/g, '    ').replace(/\r/g, '').split('\n');
  while (lines.length && !lines[0].trim()) lines.shift();
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  if (!lines.length) return '';
  const indent = Math.min(...lines.filter(l => l.trim()).map(l => l.match(/^ */)[0].length));
  lines = lines.map(l => l.slice(indent).replace(/\s+$/, ''));
  if (lines.length > maxLines) {
    const keep = lines.slice(0, maxLines - 1);
    const pad = keep[keep.length - 1].match(/^ */)[0];
    lines = keep.concat([pad + '\u2026']);
  }
  return lines.join('\n');
}

// ------------------------------------------------------------------ declarations

const CLASS_RE = /\b(class|struct|record|interface)\s+(?:(?:class|struct)\s+)?([A-Za-z_]\w*)/g; // also "record struct X"

/**
 * Parses one C# file. Returns { classes: [{ name, kind, base, summary, line,
 *   methods: [{ name, params, attrs, benchmark, summary, line, code, maskedBody, expression }] }] }.
 * Nested classes are listed separately; a class's methods are only those at its own nesting level.
 */
export function parseCSharp(src) {
  src = src.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const masked = maskCSharp(src);
  const classes = [];
  CLASS_RE.lastIndex = 0;
  let m;
  while ((m = CLASS_RE.exec(masked))) {
    const before = masked.slice(Math.max(0, m.index - 120), m.index);
    if (/:\s*$/.test(before) || /,\s*$/.test(before) || /[.(<]\s*$/.test(before) || /\bnew\s*$/.test(before)) continue; // "where T : class", "new class"...
    let j = m.index + m[0].length, open = -1;
    for (; j < masked.length; j++) {
      const c = masked[j];
      if (c === '{') { open = j; break; }
      if (c === ';') break; // positional record without a body
      if (c === '(' || c === '[') { const e = matchBrace(masked, j); if (e < 0) break; j = e; }
    }
    if (open < 0) {
      // "class X : Base;" (no body): only its base class matters
      const semi = masked.indexOf(';', m.index);
      const bm = semi > 0 && /^\s*(?:\([^)]*\))?\s*:\s*([A-Za-z_][\w.]*)/.exec(masked.slice(m.index + m[0].length, semi));
      if (bm) classes.push({ name: m[2], kind: m[1], base: bm[1].split('.').pop(), summary: '', line: lineAt(src, m.index), methods: [], members: [] });
      continue;
    }
    const close = matchBrace(masked, open);
    if (close < 0) continue;
    const header = masked.slice(m.index + m[0].length, open);
    const baseM = /^\s*(?:<[^>]*>)?\s*(?:\([^)]*\))?\s*:\s*([A-Za-z_][\w.]*)/.exec(header);
    const lineStart = masked.lastIndexOf('\n', m.index - 1) + 1;
    classes.push({
      name: m[2], kind: m[1],
      base: baseM ? baseM[1].split('.').pop() : null,
      summary: cleanSummary(docSummaryAbove(src, lineStart)), // attribute lines above are skipped
      line: lineAt(src, m.index),
      ...parseMembers(src, masked, open, close)
    });
  }
  return { classes };
}

/** Methods declared directly in the class body (open/close are the class braces). */
function parseMembers(src, masked, open, close) {
  const methods = [], members = [];
  let segStart = open + 1;
  for (let i = open + 1; i < close; i++) {
    const c = masked[i];
    if (c === '(' || c === '[') { const e = matchBrace(masked, i); if (e < 0 || e > close) break; i = e; continue; }
    if (c === ';') { tryExpressionMethod(segStart, i); segStart = i + 1; continue; }
    if (c === '}') { segStart = i + 1; continue; }
    if (c === '{') {
      const e = matchBrace(masked, i);
      if (e < 0 || e > close) break;
      tryBlockMethod(segStart, i, e);
      i = e; segStart = e + 1;
    }
  }
  return { methods, members };

  function header(from, to) {
    const h = masked.slice(from, to);
    const attrs = [];
    let k = 0;
    const ws = () => { while (k < h.length && /\s/.test(h[k])) k++; };
    ws();
    const attrStart = from + k;
    while (h[k] === '[') {
      const e = matchBrace(h, k);
      if (e < 0) break;
      attrs.push(src.slice(from + k + 1, from + e));
      k = e + 1; ws();
    }
    return { attrs, attrStart, declOffset: from + k, text: h.slice(k) };
  }

  function signature(text) {
    const t = text.trim();
    // the parameter list is the first top-level (...) directly preceded by "Name" or "Name<...>"
    for (let i = 0; i < t.length; i++) {
      if (t[i] !== '(') continue;
      const close = matchBrace(t, i);
      if (close < 0) return null;
      let j = i - 1;
      while (j >= 0 && /\s/.test(t[j])) j--;
      if (t[j] === '>') { // generic arguments of the method
        let depth = 0;
        for (; j >= 0; j--) { if (t[j] === '>') depth++; else if (t[j] === '<') { depth--; if (!depth) break; } }
        j--;
        while (j >= 0 && /\s/.test(t[j])) j--;
      }
      const im = /([A-Za-z_]\w*)$/.exec(t.slice(0, j + 1));
      if (!im || MODIFIERS.has(im[1])) { i = close; continue; } // e.g. a tuple return type
      const name = im[1];
      const generics = genericNames(t.slice(im.index + name.length, i));
      if (KEYWORDS.has(name)) return null;
      const pre = t.slice(0, im.index).trim();
      const rest = t.slice(close + 1).trim();
      if (!pre || /\b(class|struct|record|interface|enum|delegate|event|operator)\b/.test(pre) || /[=]/.test(pre)) return null;
      if (rest && !/^where\s/.test(rest) && !/^:\s*(base|this)\s*\(/.test(rest)) return null;
      const inner = t.slice(i + 1, close);
      const plist = inner.trim() ? splitTop(inner, ',') : [];
      return { name, params: plist.length, firstParam: inner.split(',')[0].trim(), paramTypes: plist.map(paramType), generics, returnType: normType(stripModifiers(pre)) };
    }
    return null;
  }

  function push(h, sig, bodyStart, end, expression) {
    const lineStart = src.lastIndexOf('\n', h.declOffset - 1) + 1;
    const pad = /^[ \t]*$/.test(src.slice(lineStart, h.declOffset)) ? src.slice(lineStart, h.declOffset) : '';
    const attrLine = src.lastIndexOf('\n', h.attrStart - 1) + 1;
    methods.push({
      name: sig.name, params: sig.params, firstParam: sig.firstParam, paramTypes: sig.paramTypes, generics: sig.generics, returnType: sig.returnType, attrs: h.attrs,
      benchmark: h.attrs.some(isBenchmarkAttribute),
      summary: cleanSummary(docSummaryAbove(src, attrLine)),
      line: lineAt(src, h.declOffset),
      code: dedent(pad + src.slice(h.declOffset, end)),
      maskedBody: masked.slice(bodyStart, expression ? end - 1 : end - 1).replace(/^\{/, ''),
      expression
    });
  }

  function tryBlockMethod(from, brace, braceEnd) {
    const h = header(from, brace);
    const sig = signature(h.text);
    if (sig) push(h, sig, brace, braceEnd + 1, false);
    else tryMember(h.text);
  }

  function tryExpressionMethod(from, semi) {
    const arrow = findTopLevelArrow(masked.slice(from, semi));
    if (arrow < 0) { tryMember(header(from, semi).text); return; }
    const h = header(from, from + arrow);
    const sig = signature(h.text);
    if (sig) push(h, sig, from + arrow + 2, semi + 1, true);
    else tryMember(h.text);
  }

  /** Field or property: records its declared type so call arguments can be typed. */
  function tryMember(text) {
    let t = text;
    const eq = t.search(/=(?!=)/);
    if (eq >= 0) t = t.slice(0, eq);
    t = t.trim();
    if (!t || /[()]/.test(t.replace(/<[^<>]*>/g, ''))) return;
    const mm = /^([\s\S]*\S)\s+([A-Za-z_]\w*)$/.exec(t);
    if (!mm) return;
    const type = normType(stripModifiers(mm[1]));
    if (type && type !== 'var' && !/\b(class|struct|record|interface|enum|delegate|event|namespace|using)\b/.test(mm[1])) members.push({ name: mm[2], type });
  }
}

function findTopLevelArrow(s) {
  let depth = 0;
  for (let i = 0; i < s.length - 1; i++) {
    const c = s[i];
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') depth--;
    else if (depth === 0 && c === '=' && s[i + 1] === '>') return i;
  }
  return -1;
}

const PARAM_MODS = new Set(['this', 'ref', 'in', 'out', 'params', 'scoped', 'readonly']);

function splitTop(s, ch) {
  const out = [];
  let depth = 0, cur = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '(' || c === '[' || c === '{' || c === '<') depth++;
    else if ((c === ')' || c === ']' || c === '}' || c === '>') && !(c === '>' && s[i - 1] === '=')) depth = Math.max(0, depth - 1);
    if (c === ch && depth === 0) { out.push(cur.trim()); cur = ''; } else cur += c;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

/** Removes leading modifier words (public, static, readonly...) from a declaration's type part. */
function stripModifiers(pre) {
  let t = String(pre).trim();
  for (;;) {
    const m = /^([A-Za-z_]\w*)\s+/.exec(t);
    if (m && (MODIFIERS.has(m[1]) || PARAM_MODS.has(m[1]))) t = t.slice(m[0].length); else break;
  }
  return t;
}

/** Whitespace-free type text without a trailing nullable mark ("ICollection< int >?" -> "ICollection<int>"). */
function normType(t) { return String(t || '').replace(/\s+/g, '').replace(/\?$/, ''); }

/** Type of one parameter declaration: attributes, modifiers, default value and name removed. */
function paramType(p) {
  let t = p.replace(/^\s*(\[[^\]]*\]\s*)+/, '');
  const eq = t.search(/=(?!>)/);
  if (eq >= 0) t = t.slice(0, eq);
  t = stripModifiers(t.trim());
  const m = /^([\s\S]*\S)\s+[A-Za-z_]\w*$/.exec(t);
  return normType(m ? m[1] : t);
}

/** Names inside "<T, U>" directly after a method name ('' for none). */
function genericNames(s) {
  const m = /^\s*<([^<>]*)>\s*$/.exec(s);
  return m ? m[1].split(',').map(x => x.trim()).filter(Boolean) : [];
}

/** Can an argument of type argT bind to a parameter of type paramT (method generics match anything)? Unknown argT is neutral. */
function typeFits(argT, paramT, generics) {
  if (!argT) return 'unknown';
  const a = normType(argT), p = normType(paramT);
  if (a === p) return 'exact';
  const esc = x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const wild = x => (generics || []).reduce((re, g) => re.replace(new RegExp('\\b' + g + '\\b', 'g'), '.+'), esc(x));
  if (wild(p) !== esc(p) && new RegExp('^' + wild(p) + '$').test(a)) return 'generic';
  // implicit conversion of an array or List<T> to a sequence interface over the same element type
  const sm = /^(?:IEnumerable|ICollection|IList|IReadOnlyList|IReadOnlyCollection)<(.+)>$/.exec(p);
  const elem = /\[\]$/.test(a) ? a.slice(0, -2) : (/^List<(.+)>$/.exec(a) || [])[1];
  if (sm && elem && typeFits(elem, sm[1], generics) && typeFits(elem, sm[1], generics) !== 'unknown') return 'convert';
  return null;
}

/** Does a service return type plausibly produce the benchmark's return type (equal, or the benchmark returns void)? */
function retFits(benchRet, svcRet, generics) {
  if (!benchRet || !svcRet) return false;
  if (benchRet === svcRet) return true;
  return typeFits(benchRet, svcRet, generics) === 'generic';
}

/** True for [Benchmark], [Benchmark(...)], [BenchmarkCategory(...), Benchmark] - not for [BenchmarkCategory] alone. */
export function isBenchmarkAttribute(attr) {
  return /(^|[\s,(])(?:BenchmarkDotNet\.Attributes\.)?Benchmark(?:Attribute)?\s*(?:\(|,|$)/.test(attr.trim());
}

// ------------------------------------------------------------------ service call detection

/**
 * For a body that is exactly one statement ('return X.Y(...);', 'X.Y(...);' or an expression body) returns the
 * calls in it, outermost first and, at equal depth, the chain's last call first: [{ name, receiver, args }].
 * Bodies with more than one statement return [].
 */
export function callCandidates(maskedBody, expression) {
  let stmt = String(maskedBody || '').trim();
  if (!stmt) return [];
  if (!expression) {
    if (topLevelCount(stmt, ';') !== 1 || !stmt.endsWith(';') || /[{}]/.test(stripParens(stmt))) return [];
    stmt = stmt.slice(0, -1).trim();
  } else stmt = stmt.replace(/;$/, '').trim();
  stmt = stmt.replace(/^return\s+/, '').replace(/^await\s+/, '');
  const out = [];
  const re = /([A-Za-z_]\w*)\s*(?:<[^<>()]*>)?\s*\(/g;
  let m;
  while ((m = re.exec(stmt))) {
    const name = m[1];
    if (KEYWORDS.has(name)) continue;
    const before = stmt.slice(0, m.index);
    if (/\bnew\s+$/.test(before)) continue; // constructor
    const open = m.index + m[0].length - 1;
    const close = matchBrace(stmt, open);
    const args = close > open ? stmt.slice(open + 1, close).trim() : '';
    const rm = /([A-Za-z_]\w*)\s*\.\s*$/.exec(before);
    out.push({ name, receiver: rm ? rm[1] : null, args: args ? topLevelCount(args, ',') + 1 : 0, argList: args ? splitTop(args, ',') : [], depth: parenDepth(stmt, m.index), i: out.length });
  }
  return out.sort((a, b) => a.depth - b.depth || b.i - a.i).map(c => ({ name: c.name, receiver: c.receiver, args: c.args, argList: c.argList }));
}

function topLevelCount(s, ch) {
  let depth = 0, n = 0;
  for (const c of s) {
    if (c === '(' || c === '[' || c === '{' || c === '<') depth++;
    else if (c === ')' || c === ']' || c === '}' || c === '>') depth = Math.max(0, depth - 1);
    else if (c === ch && depth === 0) n++;
  }
  return n;
}
function parenDepth(s, idx) { let d = 0; for (let i = 0; i < idx; i++) { if (s[i] === '(' || s[i] === '[') d++; else if (s[i] === ')' || s[i] === ']') d--; } return d; }
function stripParens(s) { let depth = 0, out = ''; for (const c of s) { if (c === '(') depth++; else if (c === ')') depth--; else if (!depth) out += c; } return out; }

// ------------------------------------------------------------------ catalog

function walkCs(dir, rel, files) {
  for (const name of fs.readdirSync(dir).sort()) {
    if (name === 'bin' || name === 'obj' || name.startsWith('.')) continue;
    const p = path.join(dir, name), r = rel ? rel + '/' + name : name;
    const st = fs.lstatSync(p);
    if (st.isSymbolicLink()) continue;
    if (st.isDirectory()) walkCs(p, r, files);
    else if (st.isFile() && name.endsWith('.cs')) files.push({ abs: p, rel: r });
  }
  return files;
}

/**
 * Builds the catalog from in-memory files [{ path: 'Benchmarks.Enum/Foo.cs', text }] (paths relative to the
 * projects directory; the first segment is the project, files without one are shared). repoPrefix is the
 * repository path of that directory (used in sourcePath for "View source" links).
 */
export function catalogFromSources(files, repoPrefix = 'src/main') {
  const byProject = new Map(); // project -> Map(className -> merged class)
  for (const f of files) {
    const project = f.path.includes('/') ? f.path.split('/')[0] : null;
    const sourcePath = repoPrefix + '/' + f.path;
    if (!byProject.has(project)) byProject.set(project, new Map());
    const classes = byProject.get(project);
    let parsed;
    try { parsed = parseCSharp(f.text); } catch (e) { console.error('catalog: skipping ' + f.path + ': ' + e.message); continue; } // degrade per file, never fail
    for (const c of parsed.classes) {
      const cur = classes.get(c.name) || { name: c.name, summary: '', sourcePath, line: c.line, base: null, methods: [], members: [] };
      if (!cur.summary && c.summary) { cur.summary = c.summary; cur.sourcePath = sourcePath; cur.line = c.line; }
      if (!cur.base && c.base) cur.base = c.base;
      for (const mem of c.members) cur.members.push(mem);
      for (const meth of c.methods) cur.methods.push({ ...meth, sourcePath, className: c.name });
      classes.set(c.name, cur);
    }
  }
  const hasBenchmarks = classes => [...classes.values()].some(c => c.methods.some(x => x.benchmark));
  const shared = [...byProject.keys()].filter(p => p && !hasBenchmarks(byProject.get(p)));

  function inherited(classes, c, seen = new Set()) {
    if (!c.base || seen.has(c.base)) return [];
    seen.add(c.base);
    const b = classes.get(c.base);
    return b ? b.methods.filter(x => x.benchmark).concat(inherited(classes, b, seen)) : [];
  }

  /** Class named by a type text ("Foo<T>", "Foo[]" -> Foo) in the project or shared projects. */
  function classByType(project, type) {
    const bare = String(type || '').replace(/<.*$/, '').replace(/\[\]$/, '').split('.').pop();
    for (const scope of [project, ...shared]) { const c = byProject.get(scope) && byProject.get(scope).get(bare); if (c) return c; }
    return null;
  }

  /** Declared type of a field/property of class c, looking through base classes. */
  function memberType(project, c, name, seen = new Set()) {
    if (!c || seen.has(c.name)) return null;
    seen.add(c.name);
    const own = c.members.find(m => m.name === name);
    return own ? own.type : memberType(project, c.base && classByType(project, c.base), name, seen);
  }

  /** Static type of an argument/receiver expression, or null when it cannot be known without a compiler. */
  function exprType(expr, project, cls) {
    const e = String(expr || '').trim().replace(/^this\s*\.\s*/, '');
    if (/^"\s*"$/.test(e)) return 'string';
    if (/^-?\d+$/.test(e)) return 'int';
    const parts = e.split(/\s*\.\s*/);
    if (!parts.every(x => /^[A-Za-z_]\w*$/.test(x))) return null;
    let type = memberType(project, cls, parts[0]);
    for (let k = 1; type && k < parts.length; k++) type = /\[\]$/.test(type) ? null : memberType(project, classByType(project, type), parts[k]);
    return type || null;
  }

  /**
   * Non-benchmark method for a call: the project first, then shared projects, then files directly in src/main.
   * Overloads are told apart by arity, then by the declared types of the arguments against the parameter TYPES,
   * then by the benchmark's return type. Still ambiguous -> null (no snippet beats a wrong one).
   */
  function findService(project, call, self, cls) {
    for (const scope of [project, ...shared.filter(p => p !== project), null]) {
      const classes = byProject.get(scope);
      if (!classes) continue;
      let hits = [];
      for (const c of classes.values()) for (const meth of c.methods) if (meth.name === call.name && !meth.benchmark && meth !== self) hits.push(meth);
      if (!hits.length) continue;
      let staticForm = false;
      if (call.receiver) { const r = hits.filter(h => h.className === call.receiver); if (r.length) { hits = r; staticForm = true; } }
      if (hits.length === 1) return hits[0];
      const exact = hits.filter(h => h.params === call.args || h.params === call.args + 1); // +1: extension 'this'
      if (exact.length) hits = exact;
      if (hits.length === 1) return hits[0];

      // argument types, with the receiver first for extension-method syntax (xs.Sum())
      const argTypes = call.argList.map(a => exprType(a, project, cls));
      const recvType = call.receiver && !staticForm ? exprType(call.receiver, project, cls) : null;
      const scored = [];
      for (const h of hits) {
        const ext = /^this\s/.test(h.firstParam || '');
        const types = ext && !staticForm ? [recvType, ...argTypes] : argTypes;
        if (types.length > h.paramTypes.length && !/^params\s/.test(h.firstParam || '')) continue;
        let score = 0, ok = true;
        types.forEach((t, k) => {
          const pt = h.paramTypes[Math.min(k, h.paramTypes.length - 1)];
          const fit = typeFits(t, pt, h.generics);
          if (fit === null) ok = false; else if (fit === 'exact') score += 2; else if (fit === 'generic') score += 1;
          else if (fit === 'convert') score += 0.5;
        });
        if (ok) scored.push({ h, score });
      }
      if (!scored.length) return null;
      const best = Math.max(...scored.map(x => x.score));
      hits = scored.filter(x => x.score === best).map(x => x.h);
      if (hits.length > 1 && self && self.returnType) {
        const byRet = hits.filter(h => retFits(self.returnType, h.returnType, h.generics));
        if (byRet.length) hits = byRet;
      }
      return hits.length === 1 ? hits[0] : null;
    }
    return null;
  }

  const suites = {};
  for (const project of [...byProject.keys()].filter(Boolean).sort()) {
    const classes = byProject.get(project);
    for (const c of [...classes.values()].sort((a, b) => a.name.localeCompare(b.name))) {
      const own = c.methods.filter(x => x.benchmark);
      const all = own.concat(inherited(classes, c).filter(x => !own.some(o => o.name === x.name)));
      if (!all.length) continue;
      const methods = {};
      for (const meth of all) try {
        const entry = { title: M.humanize(meth.name) };
        let service = null;
        for (const call of callCandidates(meth.maskedBody, meth.expression)) { service = findService(project, call, meth, c); if (service) break; }
        let summary = meth.summary;
        // a summary that is only a cref (<see cref="X.Y" />) says little: prefer the service's own summary
        if ((!summary || /^[\w.<>\x60]+\.?$/.test(summary)) && service && service.summary) summary = service.summary;
        if (!summary) summary = c.summary;
        if (summary) entry.summary = summary;
        entry.code = meth.code;
        entry.sourcePath = meth.sourcePath;
        entry.line = meth.line;
        if (service) {
          entry.serviceName = service.className + '.' + service.name;
          entry.serviceCode = service.code;
          entry.serviceSourcePath = service.sourcePath;
          entry.serviceLine = service.line;
        }
        methods[meth.name] = entry;
      } catch (e) { console.error('catalog: skipping ' + c.name + '.' + meth.name + ': ' + e.message); }
      const cls = { sourcePath: c.sourcePath, line: c.line, methods };
      if (c.summary) cls.summary = c.summary;
      (suites[project] = suites[project] || {})[c.name] = cls;
    }
  }
  return { schema: 1, repo: 'https://github.com/antomys/CuriousBenchmarks', ref: 'master', suites };
}

// ------------------------------------------------------------------ curated names

export const NAMES_FILE = path.join(ROOT, 'scripts', 'benchmark-names.json');

/** The curated names (scripts/benchmark-names.json); null when the file is missing or unreadable. */
export function loadNames(file = NAMES_FILE) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { if (e.code !== 'ENOENT') console.error('catalog: names skipped: ' + e.message); return null; }
}

const text = (x, max) => (typeof x === 'string' && x.trim() ? x.trim().slice(0, max) : null);

/**
 * Merges the curated names into a catalog (in place) and returns it. A method's title becomes
 * "type · op" (or just type), its note replaces the parsed /// summary, and type/op/compare are kept so the
 * dashboard can group rows that do the same job. Class title/about/compare/params and the suite title are copied.
 * Missing entries are ignored unless explicitly archived. Archived entries carry display metadata only
 * and can never replace an active entry. See namesProblems() for coverage.
 */
export function applyNames(catalog, names) {
  if (!names || !names.suites) return catalog;
  for (const [suite, sn] of Object.entries(names.suites)) {
    const classes = catalog.suites[suite];
    if (!classes || !sn) continue;
    if (text(sn.title, 80)) (catalog.suiteTitles = catalog.suiteTitles || {})[suite] = text(sn.title, 80);
    for (const [cn, c] of Object.entries(sn.classes || {})) {
      const cls = classes[cn];
      if (!cls || !c) continue;
      if (text(c.title, 120)) cls.title = text(c.title, 120);
      if (text(c.about, 400)) cls.about = text(c.about, 400);
      if (text(c.why, 600)) cls.why = text(c.why, 600);
      if (text(c.compare, 40)) cls.compare = text(c.compare, 40);
      if (c.params && typeof c.params === 'object') cls.params = c.params;
      // the dashboard orders rows by the catalog's method order: put the curated order first, the rest after
      const curated = Object.keys(c.methods || {}).filter(mn => cls.methods[mn]);
      const ordered = {};
      for (const mn of curated.concat(Object.keys(cls.methods).filter(mn => !curated.includes(mn)))) ordered[mn] = cls.methods[mn];
      cls.methods = ordered;
      for (const [mn, m] of Object.entries(c.methods || {})) {
        if (!m) continue;
        const type = text(m.type, 80), op = text(m.op, 80);
        if (!type) continue;
        if (m.archived === true) {
          if (!(mn in cls.methods) && /^[A-Za-z_][A-Za-z0-9_]*$/.test(mn)) {
            cls.methods[mn] = { archived: true, title: type, type, op, summary: text(m.note, 400) };
          }
          continue;
        }
        const e = cls.methods[mn];
        if (!e) continue;
        e.type = type;
        if (op) e.op = op;
        if (text(m.compare, 40)) e.compare = text(m.compare, 40);
        e.title = op ? type + ' · ' + op : type;
        if (text(m.note, 400)) e.summary = text(m.note, 400);
      }
    }
  }
  return catalog;
}

/** Benchmarks (suite|class|method keys) that have no curated type in names. */
export function namesProblems(names, keys) {
  const ok = k => { const [s, c, m] = k.split('|'); const e = names && names.suites && names.suites[s] && names.suites[s].classes && names.suites[s].classes[c]; return !!(e && e.methods && e.methods[m] && text(e.methods[m].type, 80)); };
  return keys.filter(k => !ok(k));
}

/** Builds the catalog from a directory of C# projects (default src/main), with the curated names merged in. */
export function buildCatalog(srcDir = path.join(ROOT, 'src', 'main'), repoPrefix = 'src/main', names = loadNames()) {
  const files = walkCs(srcDir, '', []).map(f => ({ path: f.rel, text: fs.readFileSync(f.abs, 'utf8') }));
  return applyNames(catalogFromSources(files, repoPrefix), names);
}

/** Serialised catalog as published (compact, trailing newline). */
export function catalogJson(catalog) { return JSON.stringify(catalog) + '\n'; }

export function countMethods(catalog) {
  return Object.values(catalog.suites).reduce((a, s) => a + Object.values(s).reduce((b, c) => b + Object.values(c.methods).filter(m => !m.archived).length, 0), 0);
}

function main() {
  const argv = process.argv.slice(2);
  const arg = k => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : null);
  const srcDir = path.resolve(ROOT, arg('--src') || 'src/main');
  const cat = buildCatalog(srcDir, path.relative(ROOT, srcDir).split(path.sep).join('/'));
  if (arg('--out')) fs.writeFileSync(path.resolve(arg('--out')), catalogJson(cat));
  else process.stdout.write(JSON.stringify(cat, null, 2) + '\n');
  console.error('catalog: ' + Object.keys(cat.suites).length + ' suites, ' + countMethods(cat) + ' benchmark methods');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(); } catch (e) { console.error('::error::' + e.message); process.exit(1); }
}
