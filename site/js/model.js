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
    N: { key: 'N', label: 'New', long: 'New: no earlier result to compare with', cls: 'info', icon: '\u2605' }
  };
  var ALLOC_VERDICT = {
    R: { key: 'R', label: 'More memory', cls: 'bad', icon: '\u25B2' },
    I: { key: 'I', label: 'Less memory', cls: 'good', icon: '\u25BC' },
    U: { key: 'U', label: 'Same memory', cls: 'neutral', icon: '=' },
    N: { key: 'N', label: 'New', cls: 'info', icon: '\u2605' }
  };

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

  /** Expands the compact row arrays of a run / latest file into objects (in place, idempotent). */
  function normalize(doc) {
    var fields = doc.fields;
    (doc.groups || []).forEach(function (g) {
      g.rows = (g.rows || []).map(function (r) {
        var o = Array.isArray(r) ? rowFromArray(fields, r) : r;
        o.suite = g.suite; o.os = g.os; o.tfm = g.tfm;
        return o;
      });
    });
    return doc;
  }

  function caseKey(r) { return r.type + '|' + r.method + '|' + r.params; }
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
    if (!iso) return 'n/a';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return iso;
    return d.toISOString().slice(0, 16).replace('T', ' ') + '\u00A0UTC';
  }
  function fmtDay(iso) {
    var d = new Date(iso);
    return isNaN(d.getTime()) ? String(iso) : d.toISOString().slice(0, 10);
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

  function geomean(values) {
    var xs = values.filter(function (v) { return isNum(v) && v > 0; });
    if (!xs.length) return null;
    var s = 0;
    xs.forEach(function (v) { s += Math.log(v); });
    return Math.exp(s / xs.length);
  }

  function countVerdicts(rows, field) {
    var c = { R: 0, I: 0, U: 0, N: 0, total: rows.length };
    rows.forEach(function (r) { var v = r[field || 'v']; if (c[v] !== undefined) c[v]++; else c.N++; });
    return c;
  }

  /** Heat-map cells keyed "os|tfm" for the given groups. */
  function legMatrix(groups, failures) {
    var cells = {};
    function cell(os, tfm) {
      var k = os + '|' + tfm;
      return cells[k] || (cells[k] = { os: os, tfm: tfm, cases: 0, R: 0, I: 0, U: 0, N: 0, aR: 0, aI: 0, legs: 0, failed: 0, partial: 0 });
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
    var labels = trend.runs.map(function (r) { return fmtDay(r.timestamp) + ' ' + r.sha7 + (r.sample ? ' (sample)' : ''); });
    var legs = Object.keys(series).sort(function (a, b) {
      var pa = a.split('|'), pb = b.split('|');
      return sortOs(pa[0], pb[0]) || sortTfm(pa[1], pb[1]);
    });
    var datasets = legs.map(function (lk) {
      var parts = lk.split('|');
      var data = trend.runs.map(function () { return null; });
      var errors = trend.runs.map(function () { return null; });
      series[lk].forEach(function (p) { data[p[0]] = p[idx]; errors[p[0]] = p[2]; });
      return { leg: lk, os: parts[0], tfm: parts[1], label: osLabel(parts[0]) + ' \u00B7 ' + tfmLabel(parts[1]), color: OS_COLOR[parts[0]] || '#555', dashed: parts[1] === 'net10.0', data: data, errors: errors };
    });
    return { labels: labels, datasets: datasets, runs: trend.runs };
  }

  var api = {
    OS_ORDER: OS_ORDER, TFM_ORDER: TFM_ORDER, OS_COLOR: OS_COLOR, TFM_COLOR: TFM_COLOR, PALETTE: PALETTE,
    VERDICT: VERDICT, ALLOC_VERDICT: ALLOC_VERDICT, MIN_THRESHOLD_PCT: MIN_THRESHOLD_PCT,
    isNum: isNum, sortOs: sortOs, sortTfm: sortTfm, osLabel: osLabel, tfmLabel: tfmLabel, shortSuite: shortSuite,
    normalize: normalize, caseKey: caseKey, caseLabel: caseLabel, flatten: flatten, uniq: uniq,
    fmtTime: fmtTime, fmtBytes: fmtBytes, fmtPct: fmtPct, fmtSignedTime: fmtSignedTime, fmtSignedBytes: fmtSignedBytes,
    fmtDate: fmtDate, fmtDay: fmtDay, fmtMetric: fmtMetric, metricValue: metricValue,
    deltaPct: deltaPct, thresholdPct: thresholdPct, classify: classify, geomean: geomean, countVerdicts: countVerdicts,
    legMatrix: legMatrix, pairAcross: pairAcross, axisValues: axisValues, barData: barData, trendData: trendData
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.CBModel = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
