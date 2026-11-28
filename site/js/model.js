/*
 * Curious Benchmarks dashboard - pure data helpers (no DOM).
 * Loaded as a classic script in the browser (window.CBModel) and by scripts/check-site.mjs in Node.
 */
(function (root) {
  'use strict';

  var OS_ORDER = ['ubuntu', 'windows', 'macos'];
  var TFM_ORDER = ['net10.0', 'net11.0'];
  var OS_LABEL = { ubuntu: 'Ubuntu', windows: 'Windows', macos: 'macOS' };
  var TFM_LABEL = { 'net10.0': '.NET 10', 'net11.0': '.NET 11' };
  // Okabe-Ito colour-blind safe palette.
  var PALETTE = ['#0072B2', '#D55E00', '#009E73', '#CC79A7', '#E69F00', '#56B4E9', '#7F7F7F', '#000000'];
  var OS_COLOR = { ubuntu: '#D55E00', windows: '#0072B2', macos: '#009E73' };
  var TFM_COLOR = { 'net10.0': '#0072B2', 'net11.0': '#D55E00' };
  var MIN_THRESHOLD_PCT = 5;

  var VERDICT = {
    R: { key: 'R', label: 'Slower', long: 'Regression: slower than the previous run, beyond the noise band', cls: 'bad', icon: '\u25B2' },
    I: { key: 'I', label: 'Faster', long: 'Improvement: faster than the previous run, beyond the noise band', cls: 'good', icon: '\u25BC' },
    U: { key: 'U', label: 'Within noise', long: 'Unchanged: the difference is smaller than the noise band', cls: 'neutral', icon: '\u2248' },
    N: { key: 'N', label: 'New', long: 'New: no earlier result to compare with', cls: 'info', icon: '\u2605' },
    X: { key: 'X', label: 'Unavailable', long: 'Unavailable: this run produced no measurement for the benchmark', cls: 'warn', icon: '!' }
  };
  var ALLOC_VERDICT = {
    R: { key: 'R', label: 'More memory', cls: 'bad', icon: '\u25B2' },
    I: { key: 'I', label: 'Less memory', cls: 'good', icon: '\u25BC' },
    U: { key: 'U', label: 'Same memory', cls: 'neutral', icon: '=' },
    N: { key: 'N', label: 'New', cls: 'info', icon: '\u2605' },
    X: { key: 'X', label: 'Unavailable', cls: 'warn', icon: '!' }
  };
  var VERDICT_CODES = ['R', 'I', 'U', 'N', 'X'];
  var SMOKE_JOBS = ['dry'];
  function isSmokeJob(job) { return SMOKE_JOBS.indexOf(String(job || '').toLowerCase()) >= 0; }

  function isNum(x) { return typeof x === 'number' && isFinite(x); }

  function sortBy(order) {
    return function (a, b) {
      var ia = order.indexOf(a), ib = order.indexOf(b);
      if (ia < 0) ia = 99; if (ib < 0) ib = 99;
      return ia - ib || String(a).localeCompare(String(b));
    };
  }
  var sortOs = sortBy(OS_ORDER);
  var sortTfm = sortBy(TFM_ORDER);

  function osLabel(os) { return OS_LABEL[os] || os; }
  function tfmLabel(tfm) { return TFM_LABEL[tfm] || tfm; }
  function shortSuite(s) { return String(s || '').replace(/^Benchmarks\./, ''); }

  function rowFromArray(fields, a) {
    var o = {};
    for (var i = 0; i < fields.length; i++) o[fields[i]] = a[i];
    return o;
  }

  // ------------------------------------------------------------------ validation
  // Everything fetched from data/ is treated as untrusted: shapes are checked, strings and numbers
  // are coerced, identifiers that end up in URLs are allow-listed, and links must be https: or
  // same-origin relative. Problems are collected in doc.issues (scripts/check-site.mjs fails on them).

  var ID_RE = /^[A-Za-z0-9._-]{1,120}$/;
  var NAME_RE = /^[A-Za-z0-9._+-]{1,80}$/;
  var SHA_RE = /^[0-9a-f]{4,40}$/i;
  var STR_FIELDS = { type: 1, method: 1, params: 1, v: 1, va: 1 };
  var NUM_FIELDS = ['mean', 'error', 'stddev', 'median', 'alloc', 'gen0', 'gen1', 'gen2', 'prevMean', 'prevAlloc', 'thr'];

  function str(x, max) { return x === null || x === undefined ? '' : String(x).slice(0, max || 500); }
  function numOrNull(x) { return isNum(x) ? x : null; }
  function isObj(x) { return x !== null && typeof x === 'object' && !Array.isArray(x); }
  var ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$/;
  /** Strict ISO-8601 timestamps only (Date parsing alone is lenient). */
  function validDate(x) { return typeof x === 'string' && ISO_RE.test(x) && !isNaN(new Date(x).getTime()); }

  /** https: absolute URLs or same-origin relative paths only; everything else -> null. */
  function safeUrl(u) {
    if (typeof u !== 'string' || !u || u.length > 2048) return null;
    if (/[\u0000-\u001f\u007f\\\s]/.test(u)) return null;
    if (/^https:\/\/[^/]/i.test(u)) {
      try { var p = new URL(u); return p.protocol === 'https:' && !p.username && !p.password ? p.href : null; } catch (e) { return null; }
    }
    if (/^[a-z][a-z0-9+.-]*:/i.test(u) || u.slice(0, 2) === '//') return null;
    return u;
  }

  function sanitizeIndex(raw) {
    if (!isObj(raw) || !Array.isArray(raw.runs)) throw new Error('index.json: unexpected format (runs must be an array)');
    var issues = [];
    var runs = [];
    raw.runs.forEach(function (r, i) {
      if (!isObj(r) || typeof r.id !== 'string' || !ID_RE.test(r.id)) { issues.push('index.json: run #' + i + ' has an invalid id'); return; }
      if (r.file !== 'runs/' + r.id + '.json') { issues.push('index.json: run ' + r.id + ' has an invalid file'); return; }
      if (!validDate(r.timestamp)) { issues.push('index.json: run ' + r.id + ' has an invalid timestamp'); return; }
      var c = isObj(r.counts) ? r.counts : {};
      var counts = {};
      ['cases', 'regressions', 'improvements', 'unchanged', 'new', 'unavailable', 'allocRegressions', 'allocImprovements', 'legs', 'plannedLegs', 'failedLegs', 'partialLegs', 'missingLegs', 'smokeLegs']
        .forEach(function (k) { counts[k] = isNum(c[k]) && c[k] >= 0 ? Math.floor(c[k]) : (c[k] === null || c[k] === undefined ? null : (issues.push('index.json: run ' + r.id + ' counts.' + k + ' is not a number'), null)); });
      ['runUrl', 'commitUrl'].forEach(function (k) { if (r[k] && !safeUrl(r[k])) issues.push('index.json: run ' + r.id + ' ' + k + ' is not an https/relative URL'); });
      var list = function (a) { return Array.isArray(a) ? a.filter(function (x) { return typeof x === 'string' && NAME_RE.test(x); }) : []; };
      runs.push({
        id: r.id, file: r.file, timestamp: r.timestamp,
        sha: SHA_RE.test(str(r.sha)) ? r.sha : '', sha7: SHA_RE.test(str(r.sha7)) ? r.sha7 : '',
        runId: isNum(r.runId) ? r.runId : null, runAttempt: isNum(r.runAttempt) ? r.runAttempt : null,
        runUrl: safeUrl(r.runUrl), commitUrl: safeUrl(r.commitUrl),
        job: typeof r.job === 'string' && NAME_RE.test(r.job) ? r.job : null,
        smoke: r.smoke === true, superseded: typeof r.superseded === 'string' && ID_RE.test(r.superseded) ? r.superseded : null,
        sample: r.sample === true, note: r.note ? str(r.note, 1000) : null,
        suites: list(r.suites), os: list(r.os), tfms: list(r.tfms), counts: counts
      });
    });
    var suites = Array.isArray(raw.suites) ? raw.suites.filter(function (s) { var ok = typeof s === 'string' && NAME_RE.test(s); if (!ok) issues.push('index.json: invalid suite name'); return ok; }) : [];
    var latest = runs.some(function (r) { return r.id === raw.latest; }) ? raw.latest : (runs[0] ? runs[0].id : null);
    return { schema: raw.schema, updated: validDate(raw.updated) ? raw.updated : null, latest: latest, suites: suites, runs: runs, issues: issues };
  }

  function sanitizeRow(fields, r, g, issues, where) {
    var o = {};
    if (Array.isArray(r)) { for (var i = 0; i < fields.length; i++) o[fields[i]] = r[i]; }
    else if (isObj(r)) { Object.keys(r).forEach(function (k) { o[k] = r[k]; }); }
    else { issues.push(where + ': row is not an array'); return null; }
    Object.keys(STR_FIELDS).forEach(function (k) { if (o[k] !== null && o[k] !== undefined && typeof o[k] !== 'string') { issues.push(where + ': ' + k + ' is not a string'); } o[k] = str(o[k]); });
    NUM_FIELDS.forEach(function (k) { if (o[k] !== null && o[k] !== undefined && !isNum(o[k])) issues.push(where + ': ' + k + ' is not a number'); o[k] = numOrNull(o[k]); });
    if (VERDICT_CODES.indexOf(o.v) < 0) { if (o.v) issues.push(where + ': unknown verdict ' + o.v); o.v = isNum(o.mean) ? 'N' : 'X'; }
    if (VERDICT_CODES.indexOf(o.va) < 0) { if (o.va) issues.push(where + ': unknown alloc verdict ' + o.va); o.va = isNum(o.alloc) ? 'N' : 'X'; }
    o.prev = isNum(o.prev) && o.prev >= 0 ? Math.floor(o.prev) : null;
    o.suite = g.suite; o.os = g.os; o.tfm = g.tfm;
    return o;
  }

  // Documents already normalized by this module. Kept private (never a property of the data), so a data file
  // cannot claim to be pre-validated, e.g. with a "_normalized": true member.
  var normalizedDocs = typeof WeakSet === 'function' ? new WeakSet() : null;

  /** Validates a run / latest document and expands its compact row arrays into objects (in place, idempotent). */
  function normalize(doc) {
    if (!isObj(doc) || !Array.isArray(doc.groups)) throw new Error('data file: unexpected format (groups must be an array)');
    if (normalizedDocs && normalizedDocs.has(doc)) return doc;
    var issues = doc.issues = [];
    var fields = Array.isArray(doc.fields) && doc.fields.every(function (f) { return typeof f === 'string'; }) ? doc.fields : null;
    if (!fields && doc.groups.some(function (g) { return g && Array.isArray(g.rows) && g.rows.some(Array.isArray); })) throw new Error('data file: fields missing');
    doc.groups = doc.groups.filter(function (g, i) {
      var ok = isObj(g) && typeof g.suite === 'string' && NAME_RE.test(g.suite) && typeof g.os === 'string' && NAME_RE.test(g.os) && typeof g.tfm === 'string' && NAME_RE.test(g.tfm);
      if (!ok) issues.push('group #' + i + ' has an invalid suite/os/tfm');
      return ok;
    });
    doc.groups.forEach(function (g) {
      var where = g.suite + '/' + g.os + '/' + g.tfm;
      ['arch', 'runtime', 'cpu', 'osVersion', 'bdn', 'runner', 'status', 'job', 'sha7', 'run'].forEach(function (k) { g[k] = g[k] === null || g[k] === undefined ? null : str(g[k], 200); });
      if (g.sha7 && !SHA_RE.test(g.sha7)) { issues.push(where + ': invalid sha7'); g.sha7 = null; }
      if (g.sha !== undefined && g.sha !== null && !SHA_RE.test(str(g.sha))) { issues.push(where + ': invalid sha'); g.sha = null; }
      if (g.timestamp !== undefined && g.timestamp !== null && !validDate(g.timestamp)) { issues.push(where + ': invalid timestamp'); g.timestamp = null; }
      if (!Array.isArray(g.rows)) { issues.push(where + ': rows missing'); g.rows = []; }
      g.rows = g.rows.map(function (r) { return sanitizeRow(fields || [], r, g, issues, where); }).filter(Boolean);
    });
    doc.failures = (Array.isArray(doc.failures) ? doc.failures : []).filter(isObj).map(function (f) {
      return { suite: str(f.suite, 80), os: str(f.os, 40), tfm: str(f.tfm, 40), status: str(f.status, 20), stage: str(f.stage, 40), message: str(f.message, 2000) };
    });
    doc.prevRuns = (Array.isArray(doc.prevRuns) ? doc.prevRuns : []).filter(function (p) { return typeof p === 'string' && ID_RE.test(p); });
    if (normalizedDocs) normalizedDocs.add(doc);
    return doc;
  }

  /** Validates a trends/<suite>.json document (in place). */
  function sanitizeTrend(t) {
    if (!isObj(t) || !Array.isArray(t.runs) || !isObj(t.series || {})) throw new Error('trend file: unexpected format');
    var issues = t.issues = [];
    t.series = t.series || {};
    t.runs = t.runs.map(function (r, i) {
      if (!isObj(r) || !validDate(r.timestamp)) issues.push('run #' + i + ' is invalid');
      r = isObj(r) ? r : {};
      return { id: str(r.id, 120), timestamp: validDate(r.timestamp) ? r.timestamp : null, sha7: SHA_RE.test(str(r.sha7)) ? r.sha7 : '', job: r.job ? str(r.job, 40) : null, sample: r.sample === true };
    });
    Object.keys(t.series).forEach(function (k) {
      var legs = t.series[k];
      if (!isObj(legs)) { issues.push(k + ': invalid series'); delete t.series[k]; return; }
      Object.keys(legs).forEach(function (lk) {
        legs[lk] = (Array.isArray(legs[lk]) ? legs[lk] : []).filter(function (p) {
          var ok = Array.isArray(p) && isNum(p[0]) && p[0] >= 0 && p[0] < t.runs.length && Math.floor(p[0]) === p[0];
          if (!ok) issues.push(k + ' ' + lk + ': invalid point');
          return ok;
        }).map(function (p) { return [p[0], numOrNull(p[1]), numOrNull(p[2]), numOrNull(p[3])]; });
      });
    });
    return t;
  }

  function caseKey(r) { return r.type + '|' + r.method + '|' + r.params; }
  /** Inverse of caseKey: splits only at the first two separators, so parameters may contain "|". */
  function splitCaseKey(key) {
    var k = String(key), a = k.indexOf('|'), b = a < 0 ? -1 : k.indexOf('|', a + 1);
    if (a < 0) return { type: k, method: '', params: '' };
    if (b < 0) return { type: k.slice(0, a), method: k.slice(a + 1), params: '' };
    return { type: k.slice(0, a), method: k.slice(a + 1, b), params: k.slice(b + 1) };
  }
  function caseLabel(r, withType) {
    var s = (withType ? r.type + '.' : '') + r.method;
    return r.params ? s + ' (' + r.params + ')' : s;
  }

  function flatten(groups) {
    var out = [];
    (groups || []).forEach(function (g) { g.rows.forEach(function (r) { out.push(r); }); });
    return out;
  }

  function uniq(arr) {
    var seen = {}, out = [];
    arr.forEach(function (x) { if (!seen[x]) { seen[x] = 1; out.push(x); } });
    return out;
  }

  // ------------------------------------------------------------------ formatting

  function sigFmt(v, digits) {
    var abs = Math.abs(v);
    var d = abs >= 100 ? 1 : abs >= 10 ? 2 : abs >= 1 ? 2 : 3;
    if (digits !== undefined) d = digits;
    return v.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: d });
  }

  /** Human readable duration from nanoseconds: 1.23 ns, 4.5 \u00B5s, 12.3 ms, 1.2 s. */
  function fmtTime(ns) {
    if (!isNum(ns)) return 'n/a';
    var abs = Math.abs(ns);
    if (abs >= 1e9) return sigFmt(ns / 1e9) + '\u00A0s';
    if (abs >= 1e6) return sigFmt(ns / 1e6) + '\u00A0ms';
    if (abs >= 1e3) return sigFmt(ns / 1e3) + '\u00A0\u00B5s';
    return sigFmt(ns) + '\u00A0ns';
  }

  /** Bytes with 1 KB = 1024 B, as BenchmarkDotNet reports them. */
  function fmtBytes(b) {
    if (b === null || b === undefined) return 'n/a';
    if (!isNum(b)) return 'n/a';
    if (b === 0) return '0\u00A0B';
    var abs = Math.abs(b);
    if (abs >= 1048576) return sigFmt(b / 1048576) + '\u00A0MB';
    if (abs >= 1024) return sigFmt(b / 1024) + '\u00A0KB';
    return sigFmt(b, 0) + '\u00A0B';
  }

  function fmtPct(p) {
    if (!isNum(p)) return 'n/a';
    var s = (p > 0 ? '+' : p < 0 ? '\u2212' : '\u00B1') + Math.abs(p).toFixed(Math.abs(p) >= 100 ? 0 : 1) + '%';
    return s;
  }

  function fmtSignedTime(ns) {
    if (!isNum(ns)) return 'n/a';
    return (ns > 0 ? '+' : ns < 0 ? '\u2212' : '\u00B1') + fmtTime(Math.abs(ns));
  }
  function fmtSignedBytes(b) {
    if (!isNum(b)) return 'n/a';
    return (b > 0 ? '+' : b < 0 ? '\u2212' : '\u00B1') + fmtBytes(Math.abs(b));
  }

  function fmtDate(iso) {
    if (!validDate(iso)) return 'n/a';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return 'n/a';
    return d.toISOString().slice(0, 16).replace('T', ' ') + '\u00A0UTC';
  }
  function fmtDay(iso) {
    if (!validDate(iso)) return 'n/a';
    var d = new Date(iso);
    return isNaN(d.getTime()) ? 'n/a' : d.toISOString().slice(0, 10);
  }

  function metricValue(r, metric) { return metric === 'alloc' ? r.alloc : r.mean; }
  function fmtMetric(v, metric) { return metric === 'alloc' ? fmtBytes(v) : fmtTime(v); }

  // ------------------------------------------------------------------ comparisons

  function deltaPct(cur, prev) {
    if (!isNum(cur) || !isNum(prev) || prev === 0) return null;
    return (cur - prev) / prev * 100;
  }

  /** Same rule as scripts/ingest.mjs: max(5 %, 2 x larger relative error). */
  function thresholdPct(a, b) {
    function rel(r) { return r && isNum(r.mean) && isNum(r.error) && r.mean > 0 ? r.error / r.mean : 0; }
    return Math.max(MIN_THRESHOLD_PCT, 200 * Math.max(rel(a), rel(b)));
  }

  /** Classifies b relative to a (a = reference). Returns R (b slower), I (b faster), U, or null. */
  function classify(a, b, metric) {
    var va = metricValue(a, metric), vb = metricValue(b, metric);
    var p = deltaPct(vb, va);
    if (p === null) {
      if (metric === 'alloc' && va === 0 && isNum(vb)) return vb >= 16 ? 'R' : 'U';
      return null;
    }
    if (metric === 'alloc') {
      if (Math.abs(vb - va) < 16) return 'U';
      return p > MIN_THRESHOLD_PCT ? 'R' : p < -MIN_THRESHOLD_PCT ? 'I' : 'U';
    }
    var thr = thresholdPct(a, b);
    return p > thr ? 'R' : p < -thr ? 'I' : 'U';
  }

  /** Geometric mean of the POSITIVE values only (zero and negative values do not fit a geometric mean). */
  function geomean(values) {
    var xs = values.filter(function (v) { return isNum(v) && v > 0; });
    if (!xs.length) return null;
    var s = 0;
    xs.forEach(function (v) { s += Math.log(v); });
    return Math.exp(s / xs.length);
  }

  /**
   * Summarises [value, reference] pairs (e.g. [.NET 11, .NET 10]) for a "typical ratio".
   * The geometric mean covers positive pairs only (both values > 0); zero transitions are counted apart
   * instead of being dropped silently: eliminated (reference > 0, value 0 - e.g. an allocation removed),
   * introduced (reference 0, value > 0 - e.g. a new allocation) and zeroBoth (0 on both sides).
   */
  function ratioSummary(pairs) {
    var s = { compared: 0, positive: 0, geomean: null, eliminated: 0, introduced: 0, zeroBoth: 0 };
    var logs = 0;
    (pairs || []).forEach(function (p) {
      var v = p && p[0], r = p && p[1];
      if (!isNum(v) || !isNum(r) || v < 0 || r < 0) return;
      s.compared++;
      if (v > 0 && r > 0) { s.positive++; logs += Math.log(v / r); }
      else if (r > 0) s.eliminated++;
      else if (v > 0) s.introduced++;
      else s.zeroBoth++;
    });
    if (s.positive) s.geomean = Math.exp(logs / s.positive);
    return s;
  }

  /** Words for a ratio below / above / around 1 (memory wording for allocation metrics). */
  function ratioWords(metric) {
    return metric === 'alloc' ? { better: 'less memory', worse: 'more memory', same: 'similar memory' } : { better: 'faster', worse: 'slower', same: 'similar' };
  }

  /** 'good' | 'bad' | 'neutral' for a ratio (lower is better); 0 (eliminated) is good. */
  function ratioTone(r) {
    if (!isNum(r) || r < 0) return null;
    return r < 0.95 ? 'good' : r > 1.05 ? 'bad' : 'neutral';
  }

  /** A single ratio: 0 -> "0 (eliminated)", otherwise "1.23×"; undefined -> "n/a". */
  function fmtRatio(r) {
    if (!isNum(r) || r < 0) return 'n/a';
    if (r === 0) return '0 (eliminated)';
    return r.toFixed(2) + '×';
  }

  /** Short notes about the zero transitions of a ratioSummary (memory wording for allocations). */
  function ratioNotes(s, metric) {
    var notes = [];
    if (!s) return notes;
    if (metric === 'alloc') {
      if (s.eliminated) notes.push('eliminated allocations: ' + s.eliminated);
      if (s.introduced) notes.push('new allocations: ' + s.introduced);
      if (s.zeroBoth) notes.push('allocation-free on both: ' + s.zeroBoth);
    } else {
      if (s.eliminated) notes.push('zero on the new side: ' + s.eliminated);
      if (s.introduced) notes.push('zero on the reference side: ' + s.introduced);
      if (s.zeroBoth) notes.push('zero on both: ' + s.zeroBoth);
    }
    return notes;
  }

  /** Relative change cur vs prev as text; for allocations 0 -> >0 is "new allocation" and >0 -> 0 "eliminated". */
  function fmtChangePct(cur, prev, metric) {
    if (!isNum(cur) || !isNum(prev)) return 'n/a';
    if (metric === 'alloc' && prev === 0) return cur > 0 ? 'new allocation' : fmtPct(0);
    var p = deltaPct(cur, prev);
    if (p === null) return 'n/a';
    return fmtPct(p) + (metric === 'alloc' && cur === 0 && prev > 0 ? ' (eliminated)' : '');
  }

  function countVerdicts(rows, field) {
    var c = { R: 0, I: 0, U: 0, N: 0, X: 0, total: rows.length };
    rows.forEach(function (r) { var v = r[field || 'v']; if (c[v] !== undefined) c[v]++; else c.N++; });
    return c;
  }

  /** Heat-map cells keyed "os|tfm" for the given groups. */
  function legMatrix(groups, failures) {
    var cells = {};
    function cell(os, tfm) {
      var k = os + '|' + tfm;
      return cells[k] || (cells[k] = { os: os, tfm: tfm, cases: 0, R: 0, I: 0, U: 0, N: 0, X: 0, aR: 0, aI: 0, legs: 0, failed: 0, partial: 0 });
    }
    (groups || []).forEach(function (g) {
      var c = cell(g.os, g.tfm);
      c.legs++;
      if (g.status === 'failed') c.failed++;
      if (g.status === 'partial') c.partial++;
      g.rows.forEach(function (r) {
        c.cases++;
        c[r.v in VERDICT ? r.v : 'N']++;
        if (r.va === 'R') c.aR++; else if (r.va === 'I') c.aI++;
      });
    });
    (failures || []).forEach(function (f) {
      var has = (groups || []).some(function (g) { return g.os === f.os && g.tfm === f.tfm && g.suite === f.suite; });
      if (!has) { var c = cell(f.os, f.tfm); c.legs++; c.failed++; }
    });
    return cells;
  }

  /**
   * Cross-TFM / cross-OS comparisons are only meaningful between results of the same code and the
   * same BenchmarkDotNet job. Among the latest groups of a suite (other axis fixed), the newest
   * group defines the reference (sha + job); groups measured on another commit or job are "stale".
   */
  function comparableGroups(groups, suite, axis, fixedValue) {
    var other = axis === 'tfm' ? 'os' : 'tfm';
    var gs = (groups || []).filter(function (g) { return g.suite === suite && g[other] === fixedValue; });
    var ref = null;
    gs.forEach(function (g) { if (!ref || String(g.timestamp || '') > String(ref.timestamp || '')) ref = g; });
    var fresh = [], stale = [];
    gs.forEach(function (g) {
      if (ref && (g.sha || null) === (ref.sha || null) && (g.job || null) === (ref.job || null)) fresh.push(g); else stale.push(g);
    });
    return { ref: ref, fresh: fresh, stale: stale };
  }

  /** Lowest value among >= 2 finite measurements (zero counts). Returns { best, winners[] } or null. */
  function pickWinner(values, keys) {
    var finite = [];
    values.forEach(function (v, i) { if (isNum(v) && v >= 0) finite.push({ v: v, k: keys[i] }); });
    if (finite.length < 2) return null;
    var best = Math.min.apply(null, finite.map(function (x) { return x.v; }));
    return { best: best, winners: finite.filter(function (x) { return x.v === best; }).map(function (x) { return x.k; }) };
  }

  /** value / reference; both zero -> 1; zero reference otherwise -> null (shown as n/a). */
  function ratio(value, reference) {
    if (!isNum(value) || !isNum(reference) || value < 0 || reference < 0) return null;
    if (reference === 0) return value === 0 ? 1 : null;
    return value / reference;
  }

  /**
   * Pairs rows of one suite across an axis ("tfm" or "os") while the other axis is fixed.
   * Returns [{ key, type, method, params, cells: { <axisValue>: row } }].
   */
  function pairAcross(groups, suite, axis, fixedValue) {
    var other = axis === 'tfm' ? 'os' : 'tfm';
    var map = {}, order = [];
    (groups || []).forEach(function (g) {
      if (g.suite !== suite || g[other] !== fixedValue) return;
      g.rows.forEach(function (r) {
        var k = caseKey(r);
        if (!map[k]) { map[k] = { key: k, type: r.type, method: r.method, params: r.params, cells: {} }; order.push(k); }
        map[k].cells[g[axis]] = r;
      });
    });
    return order.map(function (k) { return map[k]; });
  }

  /** Values available on an axis for a suite (sorted). */
  function axisValues(groups, suite, axis) {
    var vals = uniq((groups || []).filter(function (g) { return !suite || g.suite === suite; }).map(function (g) { return g[axis]; }));
    return vals.sort(axis === 'os' ? sortOs : sortTfm);
  }

  /** Builds grouped-bar chart data: labels = methods, datasets = parameter sets. */
  function barData(rows, metric) {
    var methods = uniq(rows.map(function (r) { return r.method; }));
    var params = uniq(rows.map(function (r) { return r.params; }));
    var datasets = params.map(function (p, i) {
      return {
        label: p || (metric === 'alloc' ? 'Allocated' : 'Mean'),
        color: PALETTE[i % PALETTE.length],
        data: methods.map(function (m) {
          var r = rows.filter(function (x) { return x.method === m && x.params === p; })[0];
          return r ? metricValue(r, metric) : null;
        }),
        errors: methods.map(function (m) {
          var r = rows.filter(function (x) { return x.method === m && x.params === p; })[0];
          return r && metric !== 'alloc' ? r.error : null;
        })
      };
    });
    return { labels: methods, datasets: datasets };
  }

  /** Line-chart series for one benchmark of a trends file. */
  function trendData(trend, key, metric) {
    var series = (trend.series || {})[key] || {};
    var idx = metric === 'alloc' ? 3 : 1;
    var labels = trend.runs.map(function (r) { return fmtDay(r.timestamp) + ' ' + r.sha7 + (r.job && r.job !== 'short' ? ' [' + r.job + ']' : '') + (r.sample ? ' (sample)' : ''); });
    var legs = Object.keys(series).sort(function (a, b) {
      var pa = a.split('|'), pb = b.split('|');
      return sortOs(pa[0], pb[0]) || sortTfm(pa[1], pb[1]);
    });
    var datasets = legs.map(function (lk) {
      var parts = lk.split('|');
      var job = parts.slice(2).join('|');
      var data = trend.runs.map(function () { return null; });
      var errors = trend.runs.map(function () { return null; });
      series[lk].forEach(function (p) { data[p[0]] = p[idx]; errors[p[0]] = p[2]; });
      return { leg: lk, os: parts[0], tfm: parts[1], label: osLabel(parts[0]) + ' \u00B7 ' + tfmLabel(parts[1]) + (job ? ' \u00B7 ' + job + ' job' : ''), job: job || null, color: OS_COLOR[parts[0]] || '#555', dashed: parts[1] === 'net10.0', data: data, errors: errors };
    });
    return { labels: labels, datasets: datasets, runs: trend.runs };
  }

  var api = {
    OS_ORDER: OS_ORDER, TFM_ORDER: TFM_ORDER, OS_COLOR: OS_COLOR, TFM_COLOR: TFM_COLOR, PALETTE: PALETTE,
    VERDICT: VERDICT, ALLOC_VERDICT: ALLOC_VERDICT, VERDICT_CODES: VERDICT_CODES, MIN_THRESHOLD_PCT: MIN_THRESHOLD_PCT, isSmokeJob: isSmokeJob,
    safeUrl: safeUrl, sanitizeIndex: sanitizeIndex, sanitizeTrend: sanitizeTrend, splitCaseKey: splitCaseKey,
    comparableGroups: comparableGroups, pickWinner: pickWinner, ratio: ratio,
    isNum: isNum, sortOs: sortOs, sortTfm: sortTfm, osLabel: osLabel, tfmLabel: tfmLabel, shortSuite: shortSuite,
    normalize: normalize, caseKey: caseKey, caseLabel: caseLabel, flatten: flatten, uniq: uniq,
    fmtTime: fmtTime, fmtBytes: fmtBytes, fmtPct: fmtPct, fmtSignedTime: fmtSignedTime, fmtSignedBytes: fmtSignedBytes,
    fmtDate: fmtDate, fmtDay: fmtDay, fmtMetric: fmtMetric, metricValue: metricValue,
    deltaPct: deltaPct, thresholdPct: thresholdPct, classify: classify, geomean: geomean, countVerdicts: countVerdicts,
    ratioSummary: ratioSummary, ratioWords: ratioWords, ratioTone: ratioTone, fmtRatio: fmtRatio, ratioNotes: ratioNotes, fmtChangePct: fmtChangePct,
    legMatrix: legMatrix, pairAcross: pairAcross, axisValues: axisValues, barData: barData, trendData: trendData
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.CBModel = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
