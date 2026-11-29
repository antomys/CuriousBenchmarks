/*
 * Curious Benchmarks dashboard - views, routing and charts.
 * Plain browser JavaScript; depends on Chart.js (vendor/chart.umd.min.js) and js/model.js.
 *
 * Security: every value read from data/*.json is untrusted. Files are validated by model.js
 * (sanitizeIndex / normalize / sanitizeTrend) on load, every interpolation into HTML goes through
 * esc() (text) or num() (counts), links go through link() which only allows https: and same-origin
 * relative URLs, and the data location can only be overridden on a localhost preview.
 */
(function () {
  'use strict';

  var M = window.CBModel;
  var REPO = 'https://github.com/antomys/CuriousBenchmarks';
  var main = document.getElementById('main');
  var banner = document.getElementById('banner');
  var state = { base: null, index: null, latest: null, runs: {}, trends: {}, charts: [], route: null };

  // ------------------------------------------------------------------ utilities

  function esc(s) {
    return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /** A count for HTML output: finite numbers only, everything else renders as 0. */
  function num(x) { return M.isNum(x) ? esc(String(x)) : '0'; }

  function plural(n, one, many) { return n === 1 ? one : many; }

  function idHtml(text) {
    return '<span class="bench-id">' + esc(text).replace(/\./g, '<wbr>.').replace(/\(/g, '<wbr>(') + '</span>';
  }

  /** Link with an allow-listed URL (https: or same-origin relative); otherwise plain content. */
  function link(url, innerHtml) {
    var u = M.safeUrl(url);
    return u ? '<a href="' + esc(u) + '">' + innerHtml + '</a>' : innerHtml;
  }

  function cssVar(name) { return getComputedStyle(document.documentElement).getPropertyValue(name).trim(); }

  function fetchJson(path) {
    return fetch(state.base + path, { cache: 'no-cache' }).then(function (r) {
      if (!r.ok) throw new Error(path + ': HTTP ' + r.status);
      return r.json();
    });
  }

  /**
   * Local preview only: ?data=<relative path> lets a developer point the dashboard at another data
   * folder on the same origin. Ignored on any non-localhost host (e.g. GitHub Pages).
   */
  function previewDataOverride() {
    var h = location.hostname;
    if (h !== 'localhost' && h !== '127.0.0.1' && h !== '[::1]' && h !== '::1') return null;
    var v = new URLSearchParams(location.search).get('data');
    if (!v || !/^[A-Za-z0-9._\/-]{1,200}$/.test(v) || v.slice(0, 2) === '//') return null;
    try { if (new URL(v, location.href).origin !== location.origin) return null; } catch (e) { return null; }
    return v.replace(/\/?$/, '/');
  }

  function detectBase() {
    // Deployed site: ./data/ (copied from docs/data). Local preview of the repo: ../docs/data/.
    var local = /\/site\/(index\.html)?$/.test(location.pathname);
    var override = previewDataOverride();
    var candidates = override ? [override] : local ? ['../docs/data/', 'data/'] : ['data/', '../docs/data/'];
    var i = 0;
    function next() {
      if (i >= candidates.length) return Promise.reject(new Error('Could not find the results data (index.json).'));
      var base = candidates[i++];
      return fetch(base + 'index.json', { cache: 'no-cache' }).then(function (r) {
        if (!r.ok) return next();
        state.base = base;
        return r.json();
      }, next);
    }
    return next();
  }

  function reportIssues(what, issues) {
    if (issues && issues.length && window.console) console.warn(what + ': ' + issues.length + ' invalid value(s) ignored', issues.slice(0, 5));
  }

  function loadRun(entry) {
    if (state.runs[entry.id]) return Promise.resolve(state.runs[entry.id]);
    return fetchJson(entry.file).then(function (run) {
      M.normalize(run);
      reportIssues(entry.file, run.issues);
      state.runs[entry.id] = run;
      return run;
    });
  }

  function loadTrend(suite) {
    if (state.trends[suite]) return Promise.resolve(state.trends[suite]);
    return fetchJson('trends/' + encodeURIComponent(suite) + '.json').then(function (t) {
      M.sanitizeTrend(t);
      reportIssues('trends/' + suite, t.issues);
      state.trends[suite] = t;
      return t;
    });
  }

  function parseHash() {
    var h = location.hash.replace(/^#\/?/, '');
    var q = h.indexOf('?');
    return { name: (q < 0 ? h : h.slice(0, q)) || 'overview', params: new URLSearchParams(q < 0 ? '' : h.slice(q + 1)) };
  }

  /** Escaped href for an in-app route. */
  function hashFor(name, params) {
    var qs = new URLSearchParams();
    Object.keys(params || {}).forEach(function (k) { if (params[k] !== null && params[k] !== undefined && params[k] !== '') qs.set(k, params[k]); });
    var s = qs.toString();
    return '#/' + name + (s ? '?' + s : '');
  }
  function href(name, params) { return esc(hashFor(name, params)); }

  function paramsObject(p) { var o = {}; p.forEach(function (v, k) { o[k] = v; }); return o; }

  function badge(code, table, extra) {
    var v = (table || M.VERDICT)[code] || M.VERDICT.N;
    return '<span class="badge ' + esc(v.cls) + '" title="' + esc(v.long || v.label) + '"><span aria-hidden="true">' + esc(v.icon) + '</span> ' + esc(extra || v.label) + '</span>';
  }

  function sel(id, label, options, value, help) {
    return '<div class="field"><label for="' + esc(id) + '">' + esc(label) + '</label>' +
      '<select id="' + esc(id) + '" name="' + esc(id) + '" data-param="' + esc(id) + '"' + (help ? ' aria-describedby="' + esc(id) + '-help"' : '') + '>' +
      options.map(function (o) {
        return '<option value="' + esc(o.value) + '"' + (String(o.value) === String(value) ? ' selected' : '') + '>' + esc(o.label) + '</option>';
      }).join('') + '</select>' + (help ? '<small id="' + esc(id) + '-help">' + esc(help) + '</small>' : '') + '</div>';
  }

  function runTags(r) {
    return (r.sample ? ' <span class="pill sample">sample</span>' : '') +
      (r.smoke ? ' <span class="pill smoke" title="dry job: one iteration, a smoke test rather than a measurement">smoke test</span>' : '') +
      (r.superseded ? ' <span class="pill stale" title="A later attempt of the same workflow run replaced this one">superseded</span>' : '');
  }

  var METRIC_OPTS = [{ value: 'mean', label: 'Mean time per operation' }, { value: 'alloc', label: 'Allocated memory per operation' }];
  var SCALE_OPTS = [{ value: 'linear', label: 'Linear' }, { value: 'log', label: 'Logarithmic' }];

  function suiteOpts(suites) { return suites.map(function (s) { return { value: s, label: M.shortSuite(s) }; }); }
  function osOpts(list) { return list.map(function (o) { return { value: o, label: M.osLabel(o) }; }); }
  function tfmOpts(list) { return list.map(function (t) { return { value: t, label: M.tfmLabel(t) + ' (' + t + ')' }; }); }

  function pick(value, allowed, fallback) {
    return allowed.indexOf(value) >= 0 ? value : (allowed.indexOf(fallback) >= 0 ? fallback : allowed[0]);
  }

  function metricHelp(metric) {
    return metric === 'alloc'
      ? 'Bytes allocated on the managed heap per operation (1 KB = 1024 B). Lower is better; 0 B means no garbage was created.'
      : 'Average wall-clock time of one operation. Lower is better. 1 \u00B5s = 1,000 ns; 1 ms = 1,000 \u00B5s.';
  }

  function commitLink(sha, sha7) {
    if (!sha7) return '';
    var code = '<code>' + esc(sha7) + '</code>';
    return sha ? link(REPO + '/commit/' + encodeURIComponent(sha), code) : code;
  }

  function legMeta(g) {
    if (!g) return '';
    var bits = [M.osLabel(g.os) + (g.arch ? ' (' + g.arch + ')' : ''), g.runtime, g.cpu].filter(Boolean);
    var when = g.timestamp ? ' \u00B7 measured ' + esc(M.fmtDate(g.timestamp)) : '';
    var commit = g.sha7 ? ' \u00B7 commit ' + commitLink(g.sha, g.sha7) : '';
    var job = g.job ? ' \u00B7 BenchmarkDotNet job <strong>' + esc(g.job) + '</strong>' : '';
    return '<p class="meta">' + esc(bits.join(' \u00B7 ')) + when + commit + job + (g.sample ? ' \u00B7 <span class="pill sample">sample</span>' : '') + '</p>';
  }

  function destroyCharts() { state.charts.forEach(function (c) { c.destroy(); }); state.charts = []; }

  function chartTheme() {
    if (!window.Chart) return;
    Chart.defaults.color = cssVar('--muted') || '#555';
    Chart.defaults.borderColor = cssVar('--grid') || '#ddd';
    Chart.defaults.font.family = getComputedStyle(document.body).fontFamily;
    Chart.defaults.font.size = 12;
    Chart.defaults.animation = false;
  }

  function chartBox(id, height, label) {
    return '<div class="chart-box" style="height:' + num(Math.round(height)) + 'px"><canvas id="' + esc(id) + '" role="img" aria-label="' + esc(label) + '">' + esc(label) + '. The same numbers are listed in the table below.</canvas></div>';
  }

  function barChart(id, data, metric, scale) {
    var el = document.getElementById(id);
    if (!el || !window.Chart) return null;
    var log = scale === 'log';
    var chart = new Chart(el, {
      type: 'bar',
      data: {
        labels: data.labels,
        datasets: data.datasets.map(function (d) {
          return { label: d.label, data: d.data.map(function (v) { return log && v === 0 ? null : v; }), backgroundColor: d.color, borderColor: d.color, borderWidth: 1, errors: d.errors, maxBarThickness: 28 };
        })
      },
      options: {
        indexAxis: 'y', responsive: true, maintainAspectRatio: false,
        scales: {
          x: {
            type: log ? 'logarithmic' : 'linear', beginAtZero: !log,
            title: { display: true, text: (metric === 'alloc' ? 'Allocated per operation' : 'Mean time per operation') + (log ? ' (log scale)' : '') + ' \u2014 lower is better' },
            ticks: {
              callback: function (v) { return M.fmtMetric(Number(v), metric); },
              maxTicksLimit: function (ctx) { return ctx.chart.width < 480 ? 4 : 8; },
              autoSkipPadding: 12, maxRotation: 0
            }
          },
          y: { ticks: {
            autoSkip: false,
            callback: function (v) {
              var l = this.getLabelForValue(v), max = Math.max(14, Math.floor(this.chart.width / 13) - 2);
              var ctx = this.ctx, ticks = this.options.ticks;
              var maxWidth = this.maxWidth - ticks.padding - this.options.grid.tickLength;
              return (Array.isArray(l) ? l : [l]).map(function (s, i) {
                if (i === 0) return s.length > max ? '\u2026' + s.slice(-(max - 1)) : s;
                ctx.save();
                ctx.font = Chart.helpers.toFont(ticks.font).string;
                if (ctx.measureText(s).width > maxWidth) {
                  while (s.length && ctx.measureText(s + '\u2026').width > maxWidth) s = s.slice(0, -1);
                  s += '\u2026';
                }
                ctx.restore();
                return s;
              });
            }
          } }
        },
        plugins: {
          legend: { display: data.datasets.length > 1, position: 'top' },
          tooltip: {
            callbacks: {
              title: function (items) {
                return (data.fullLabels || data.labels)[items[0].dataIndex];
              },
              label: function (ctx) {
                var err = ctx.dataset.errors && ctx.dataset.errors[ctx.dataIndex];
                return ctx.dataset.label + ': ' + M.fmtMetric(ctx.raw, metric) + (M.isNum(err) && err > 0 ? ' \u00B1 ' + M.fmtTime(err) : '');
              }
            }
          }
        }
      }
    });
    state.charts.push(chart);
    return chart;
  }

  function barHeight(data) {
    var bars = data.labels.length * Math.max(1, data.datasets.length);
    return Math.max(170, Math.min(1800, bars * 20 + data.labels.length * 10 + 90));
  }

  /** Empty-state box; text is plain text (escaped here). */
  function emptyState(text) { return '<div class="empty"><p>' + esc(text) + '</p></div>'; }

  /** Default suite: the first one that has comparable results in latest.json (else the first listed). */
  function defaultSuite(suites) {
    var withData = suites.filter(function (s) { return state.latest.groups.some(function (g) { return g.suite === s; }); });
    return withData[0] || suites[0];
  }

  function headlineEntry() {
    var idx = state.index;
    return idx.runs.filter(function (r) { return r.id === idx.latest; })[0] || idx.runs[0];
  }

  // ------------------------------------------------------------------ overview

  function viewOverview() {
    var idx = state.index;
    var entry = headlineEntry();
    if (!entry) return Promise.resolve('<h1>Benchmark results</h1>' + emptyState('No benchmark runs have been recorded yet.'));
    return loadRun(entry).then(function (run) {
      var c = entry.counts || {};
      var cells = M.legMatrix(run.groups, run.failures);
      var oses = M.uniq(Object.keys(cells).map(function (k) { return cells[k].os; })).sort(M.sortOs);
      var tfms = M.uniq(Object.keys(cells).map(function (k) { return cells[k].tfm; })).sort(M.sortTfm);
      var rows = M.flatten(run.groups);
      var changed = rows.filter(function (r) { return r.v === 'R' || r.v === 'I'; })
        .map(function (r) { return { r: r, pct: M.deltaPct(r.mean, r.prevMean) }; });
      var slower = changed.filter(function (x) { return x.r.v === 'R'; }).sort(function (a, b) { return b.pct - a.pct; }).slice(0, 5);
      var faster = changed.filter(function (x) { return x.r.v === 'I'; }).sort(function (a, b) { return a.pct - b.pct; }).slice(0, 5);
      var legs = M.isNum(c.legs) ? c.legs : 0;
      var okLegs = Math.max(0, legs - (c.failedLegs || 0) - (c.partialLegs || 0));
      var newer = idx.runs.slice(0, idx.runs.indexOf(entry)).filter(function (r) { return r.smoke || r.superseded; });

      var html = '<h1>Benchmark results</h1>' +
        '<p class="lead">Automated <a href="https://benchmarkdotnet.org/">BenchmarkDotNet</a> measurements of the experiments in this repository, ' +
        'run on GitHub-hosted machines for <strong>.NET 10</strong> and <strong>.NET 11</strong> on <strong>Ubuntu, Windows and macOS</strong>. ' +
        'For every number on this site, <strong>lower is better</strong>.</p>';
      if (newer.length) html += '<p class="hint">' + num(newer.length) + ' newer smoke-test or superseded ' + plural(newer.length, 'run is', 'runs are') + ' not used as the headline; see <a href="' + href('changes', { run: newer[0].id }) + '">Changes</a>.</p>';

      var speed = [['R', c.regressions], ['I', c.improvements], ['U', c.unchanged], ['N', c['new']]];
      if (c.unavailable) speed.push(['X', c.unavailable]);
      var segments = speed.filter(function (item) { return item[1] > 0; }).map(function (item) {
        var v = M.VERDICT[item[0]];
        return '<span class="seg ' + esc(v.cls) + '" style="flex-grow:' + num(item[1]) + '" title="' + num(item[1]) + ' ' + esc(v.label.toLowerCase()) + '"></span>';
      }).join('');

      function legCount(n, cls) {
        return '<b class="' + (n ? esc(cls) : 'zero') + '">' + num(n) + '</b>';
      }

      html += '<section aria-labelledby="h-latest"><h2 id="h-latest">Latest run</h2><div class="run-panel">' +
        '<div class="run-id"><p class="run-date">' + esc(M.fmtDate(entry.timestamp)) + '</p>' +
        '<p class="meta">commit ' + (entry.sha7 ? link(entry.commitUrl, '<code>' + esc(entry.sha7) + '</code>') : 'n/a') +
        ' \u00B7 job <strong>' + esc(entry.job || 'n/a') + '</strong>' + runTags(entry) + '</p>' +
        '<p class="meta">' + num(entry.suites.length) + ' ' + plural(entry.suites.length, 'suite', 'suites') + ' \u00B7 ' +
        num(c.cases) + ' ' + plural(c.cases, 'measurement', 'measurements') + (entry.runUrl ? ' \u00B7 ' + link(entry.runUrl, 'CI log') : '') + '</p>' +
        '<p class="meta">Legs: ' + legCount(okLegs, '') + ' complete \u00B7 ' + legCount(c.partialLegs, 'warn') +
        ' partial \u00B7 ' + legCount(c.failedLegs, 'bad') + ' failed' +
        (c.missingLegs ? ' \u00B7 ' + legCount(c.missingLegs, 'bad') + ' missing' : '') +
        (M.isNum(c.plannedLegs) ? ' of ' + legCount(c.plannedLegs, '') + ' planned' : '') + '</p>' +
        '<p class="hint">A \u201cleg\u201d is one suite on one OS with one .NET version.</p></div>' +
        '<div class="run-speed"><h3 class="sr-only">Speed vs previous run</h3><p class="label" aria-hidden="true">Speed vs previous run</p><ul class="figures" role="list">' +
        speed.map(function (item) {
          var v = M.VERDICT[item[0]];
          return '<li><a href="' + href('changes', { run: entry.id, v: item[0] }) + '" title="' + esc(v.long || v.label) + '">' +
            '<span class="fig' + (item[1] ? '' : ' zero') + '">' + num(item[1]) + '</span> ' +
            '<span class="fig-label"><span class="glyph ' + esc(v.cls) + '" aria-hidden="true">' + esc(v.icon) + '</span> ' + esc(v.label) + '</span></a></li>';
        }).join('') + '</ul>' +
        (segments ? '<div class="verdict-bar" aria-hidden="true">' + segments + '</div>' : '') +
        '<p class="meta">Memory: <a href="' + href('changes', { run: entry.id, v: 'R', metric: 'alloc' }) + '"><b>' + num(c.allocRegressions) + '</b> more<span class="sr-only"> memory allocated</span></a>' +
        ' \u00B7 <a href="' + href('changes', { run: entry.id, v: 'I', metric: 'alloc' }) + '"><b>' + num(c.allocImprovements) + '</b> less<span class="sr-only"> memory allocated</span></a></p></div>' +
        '</div></section>';

      // Heat map
      html += '<section aria-labelledby="h-heat"><h2 id="h-heat">Changes by platform</h2>' +
        '<p>Each cell counts the measurements of the latest run on that OS and .NET version, and how many got slower or faster than the previous run. ' +
        'A red edge marks more slow-downs, a green edge more speed-ups. Select a cell to see the details.</p>' +
        '<div class="table-wrap"><table class="heat"><caption class="sr-only">Changes per operating system and .NET version</caption><thead><tr><th scope="col">OS</th>' +
        tfms.map(function (t) { return '<th scope="col">' + esc(M.tfmLabel(t)) + ' <small>' + esc(t) + '</small></th>'; }).join('') + '</tr></thead><tbody>' +
        oses.map(function (os) {
          return '<tr><th scope="row">' + esc(M.osLabel(os)) + '</th>' + tfms.map(function (t) {
            var cell = cells[os + '|' + t];
            if (!cell) return '<td class="heat-cell none">not run</td>';
            var score = cell.cases ? (cell.I - cell.R) / cell.cases : 0;
            var level = cell.failed ? 'fail' : score <= -0.2 ? 'bad2' : score < 0 ? 'bad1' : score >= 0.2 ? 'good2' : score > 0 ? 'good1' : 'flat';
            return '<td class="heat-cell ' + level + '"><a href="' + href('changes', { run: entry.id, os: os, tfm: t, v: 'all' }) + '">' +
              '<span class="n">' + num(cell.cases) + ' ' + plural(cell.cases, 'measurement', 'measurements') + '</span>' +
              '<span><span class="glyph bad" aria-hidden="true">\u25B2</span> ' + num(cell.R) + ' slower \u00B7 <span class="glyph good" aria-hidden="true">\u25BC</span> ' + num(cell.I) + ' faster</span>' +
              (cell.N ? '<span>' + num(cell.N) + ' new</span>' : '') +
              (cell.X ? '<span>' + num(cell.X) + ' unavailable</span>' : '') +
              (cell.failed || cell.partial ? '<span class="fail-note">' + (cell.failed ? num(cell.failed) + ' failed' : '') + (cell.failed && cell.partial ? ', ' : '') + (cell.partial ? num(cell.partial) + ' partial' : '') + ' ' + plural((cell.failed || 0) + (cell.partial || 0), 'leg', 'legs') + '</span>' : '') +
              '</a></td>';
          }).join('') + '</tr>';
        }).join('') + '</tbody></table></div></section>';

      function changeTable(list, title, id) {
        if (!list.length) return '<div><h3 id="' + id + '">' + esc(title) + '</h3><p class="hint">Nothing beyond the noise band.</p></div>';
        return '<div><h3 id="' + id + '">' + esc(title) + '</h3><div class="table-wrap"><table class="compact" aria-labelledby="' + id + '"><thead><tr><th scope="col">Benchmark</th><th scope="col" class="num">Previous / now</th><th scope="col" class="num">Change</th></tr></thead><tbody>' +
          list.map(function (x) {
            var r = x.r;
            return '<tr><td class="wrap-any"><span class="suite-tag">' + esc(M.shortSuite(r.suite)) + '</span>' + idHtml(M.caseLabel(r, true)) +
              '<br><small class="meta">' + esc(M.osLabel(r.os) + ' \u00B7 ' + M.tfmLabel(r.tfm)) + '</small></td>' +
              '<td class="num"><span class="prev">' + esc(M.fmtTime(r.prevMean)) + '</span><br><span class="now">' + esc(M.fmtTime(r.mean)) + '</span></td><td class="num">' + badge(r.v, null, M.fmtPct(x.pct)) + '</td></tr>';
          }).join('') + '</tbody></table></div></div>';
      }
      html += '<section aria-labelledby="h-top"><h2 id="h-top">Biggest changes since the previous run</h2><div class="two-col">' +
        changeTable(slower, 'Slowed down the most', 'h-top-slow') + changeTable(faster, 'Sped up the most', 'h-top-fast') + '</div>' +
        '<p><a href="' + href('changes', { run: entry.id }) + '">All changes \u2192</a></p></section>';

      // Suites
      var snap = state.latest.groups;
      html += '<section aria-labelledby="h-suites"><h2 id="h-suites">Suites</h2><div class="table-wrap"><table><thead><tr><th scope="col">Suite</th><th scope="col" class="num">Benchmarks</th><th scope="col">Platforms with results</th><th scope="col">Last measured</th><th scope="col">Explore</th></tr></thead><tbody>' +
        idx.suites.map(function (s) {
          var gs = snap.filter(function (g) { return g.suite === s; });
          var keys = M.uniq(M.flatten(gs).map(M.caseKey));
          var last = gs.map(function (g) { return g.timestamp || ''; }).sort().pop();
          return '<tr><th scope="row"><a href="' + href('suite', { s: s }) + '">' + esc(M.shortSuite(s)) + '</a></th><td class="num">' + num(keys.length) + '</td><td>' + num(gs.length) + ' of 6</td><td>' + esc(last ? M.fmtDate(last) : 'never') + '</td>' +
            '<td class="links"><a href="' + href('suite', { s: s }) + '">Charts</a> <a href="' + href('tfm', { s: s }) + '">.NET 10 vs 11</a> <a href="' + href('trends', { s: s }) + '">Trends</a></td></tr>';
        }).join('') + '</tbody></table></div></section>';

      html += readingGuide(true);
      return html;
    });
  }

  function readingGuide(collapsed) {
    var body = '<ul>' +
      '<li><strong>Mean</strong> is the average time one call of the benchmarked code takes. Units: ns (nanosecond, a billionth of a second), \u00B5s (= 1,000 ns), ms (= 1,000 \u00B5s), s.</li>' +
      '<li><strong>Error</strong> (\u00B1) is half of the 99.9% confidence interval: the true mean is very likely within mean \u00B1 error. <strong>StdDev</strong> shows how much single measurements varied.</li>' +
      '<li><strong>Allocated</strong> is the managed memory created per call (1 KB = 1,024 bytes). Less allocation means less work for the garbage collector. <strong>Gen0</strong> counts garbage collections per 1,000 calls.</li>' +
      '<li><strong>Lower is better</strong> for every metric shown here.</li>' +
      '<li><strong>Slower / Faster</strong> compare a measurement with the most recent earlier run on the same OS and .NET version <em>with the same BenchmarkDotNet job</em>. ' +
      'A change is only flagged when it exceeds the <strong>noise band</strong>: the larger of 5% and twice the relative error of either run. Everything else is shown as \u201cwithin noise\u201d. ' +
      '<strong>Unavailable</strong> means the run produced no measurement for that benchmark (for example it threw or timed out).</li>' +
      '<li><strong>Caveat \u2014 shared CI machines are noisy.</strong> GitHub-hosted runners are virtual machines shared with other workloads, and the hardware behind a label can change between runs. ' +
      'Treat single flagged changes as hints, look at the <a href="#/trends">trend</a> before drawing conclusions, and re-run locally for decisions. Runs of the <em>dry</em> job (a single iteration) are <strong>smoke tests</strong>: they are listed under Changes but never used for the latest results, trends or as a baseline.</li>' +
      '<li><strong>Cross-version and cross-platform</strong> comparisons only use results of the same commit and job; results left over from an older commit are listed separately instead of being compared. They compare whole machines (CPU, virtualisation, OS), not just operating systems: macOS runners are Apple Silicon (arm64), Ubuntu and Windows runners are x64.</li>' +
      '</ul>';
    return collapsed
      ? '<details class="guide"><summary>How to read these numbers</summary>' + body + '</details>'
      : '<section aria-labelledby="h-guide"><h2 id="h-guide">How to read these numbers</h2>' + body + '</section>';
  }

  // ------------------------------------------------------------------ suite view

  function resultTable(rows, caption) {
    return '<div class="table-wrap"><table><caption>' + esc(caption) + '</caption><thead><tr>' +
      '<th scope="col">Method</th><th scope="col">Parameters</th><th scope="col" class="num">Mean</th><th scope="col" class="num">Error (\u00B1)</th><th scope="col" class="num">StdDev</th>' +
      '<th scope="col" class="num">Allocated</th><th scope="col" class="num">Gen0 / 1k ops</th><th scope="col" class="num">Previous mean</th><th scope="col" class="num">\u0394 time</th><th scope="col">vs previous</th></tr></thead><tbody>' +
      rows.map(function (r) {
        var pct = M.deltaPct(r.mean, r.prevMean);
        return '<tr><th scope="row">' + esc(r.method) + '</th><td>' + esc(r.params || '\u2014') + '</td><td class="num">' + esc(M.fmtTime(r.mean)) + '</td>' +
          '<td class="num">' + esc(M.isNum(r.error) ? M.fmtTime(r.error) : 'n/a') + '</td><td class="num">' + esc(M.isNum(r.stddev) ? M.fmtTime(r.stddev) : 'n/a') + '</td>' +
          '<td class="num">' + esc(M.fmtBytes(r.alloc)) + '</td><td class="num">' + esc(M.isNum(r.gen0) ? r.gen0 : 'n/a') + '</td>' +
          '<td class="num">' + esc(M.fmtTime(r.prevMean)) + '</td><td class="num">' + esc(pct === null ? '\u2014' : M.fmtSignedTime(r.mean - r.prevMean) + ' (' + M.fmtPct(pct) + ')') + '</td>' +
          '<td>' + badge(r.v) + (r.va === 'R' || r.va === 'I' ? ' ' + badge(r.va, M.ALLOC_VERDICT) : '') + '</td></tr>';
      }).join('') + '</tbody></table></div>';
  }

  function viewSuite(p) {
    var groups = state.latest.groups;
    var suites = state.index.suites;
    if (!suites.length) return Promise.resolve('<h1>Suites</h1>' + emptyState('No suites have been recorded yet.'));
    var s = pick(p.get('s'), suites, defaultSuite(suites));
    var oses = M.axisValues(groups, s, 'os');
    var os = pick(p.get('os'), oses, 'ubuntu');
    var tfms = M.axisValues(groups.filter(function (g) { return g.os === os; }), s, 'tfm');
    var tfm = pick(p.get('tfm'), tfms, 'net11.0');
    var metric = pick(p.get('metric'), ['mean', 'alloc'], 'mean');
    var scale = pick(p.get('scale'), ['linear', 'log'], 'linear');
    var g = groups.filter(function (x) { return x.suite === s && x.os === os && x.tfm === tfm; })[0];
    var after = [];
    var html = '<h1>' + esc(M.shortSuite(s)) + ' <small>suite</small></h1>' +
      '<p class="lead">Each chart compares the methods of one benchmark class. Bars are grouped by parameter set. ' +
      link(REPO + '/tree/master/src/main/' + encodeURIComponent(s), 'What does this suite measure? (source &amp; readme)') + '</p>' +
      '<form class="controls" aria-label="Chart options" onsubmit="return false">' +
      sel('s', 'Suite', suiteOpts(suites), s) + sel('os', 'Operating system', osOpts(oses.length ? oses : ['ubuntu']), os) +
      sel('tfm', '.NET version', tfmOpts(tfms.length ? tfms : ['net11.0']), tfm) + sel('metric', 'Metric', METRIC_OPTS, metric) +
      sel('scale', 'Scale', SCALE_OPTS, scale) + '</form><p class="hint">' + esc(metricHelp(metric)) + ' Logarithmic scale helps when bars differ by orders of magnitude.</p>';
    if (!g || !g.rows.length) {
      return Promise.resolve(html + emptyState(oses.length
        ? 'No results for this suite on ' + M.osLabel(os) + ' / ' + tfm + ' yet.'
        : 'No comparable results for this suite yet: every leg failed or only smoke-test (dry) runs exist. The Changes page lists failures and smoke runs.'));
    }
    html += legMeta(g);
    var types = M.uniq(g.rows.map(function (r) { return r.type; }));
    types.forEach(function (t, i) {
      var rows = g.rows.filter(function (r) { return r.type === t; });
      var data = M.barData(rows, metric);
      var id = 'chart-' + i;
      html += '<section class="bench" aria-labelledby="h-' + id + '"><h2 id="h-' + id + '">' + esc(t) + '</h2>' +
        chartBox(id, barHeight(data), (metric === 'alloc' ? 'Allocated memory' : 'Mean time') + ' of ' + t + ' methods on ' + M.osLabel(os) + ' with ' + M.tfmLabel(tfm)) +
        '<details' + (types.length === 1 ? ' open' : '') + '><summary>Table: all numbers for ' + esc(t) + '</summary>' + resultTable(rows, t + ' on ' + M.osLabel(os) + ', ' + M.tfmLabel(tfm)) + '</details></section>';
      after.push(function () { barChart(id, data, metric, scale); });
    });
    return Promise.resolve({ html: html, after: after });
  }

  // ------------------------------------------------------------------ axis comparisons (tfm / os)

  function staleNote(stale, axis) {
    if (!stale.length) return '';
    var label = axis === 'tfm' ? M.tfmLabel : M.osLabel;
    return stale.map(function (g) { return label(g[axis]) + ' (commit ' + (g.sha7 || '?') + ', ' + (g.job || '?') + ' job, ' + M.fmtDate(g.timestamp) + ')'; }).join('; ');
  }

  function axisSummary(groups, axis, fixed, values, metric) {
    var rows = state.index.suites.map(function (s) {
      var cg = M.comparableGroups(groups, s, axis, fixed);
      return { suite: s, pairs: M.pairAcross(cg.fresh, s, axis, fixed), stale: cg.stale };
    }).filter(function (x) { return x.pairs.length || x.stale.length; });
    if (!rows.length) return '';
    var staleCol = '<th scope="col">Excluded<br><small>(older commit or other job)</small></th>';
    function staleCell(x) {
      var label = axis === 'tfm' ? M.tfmLabel : M.osLabel;
      return '<td>' + (x.stale.length ? esc(x.stale.map(function (g) { return label(g[axis]); }).join(', ')) : '\u2014') + '</td>';
    }
    if (axis === 'tfm') {
      return '<div class="table-wrap"><table><caption>Summary by suite (' + esc(M.osLabel(fixed)) + ')</caption><thead><tr><th scope="col">Suite</th><th scope="col" class="num">Compared</th>' +
        '<th scope="col" class="num">' + (metric === 'alloc' ? 'Less memory' : 'Faster') + ' on .NET 11</th><th scope="col" class="num">' + (metric === 'alloc' ? 'More memory' : 'Slower') + ' on .NET 11</th><th scope="col" class="num">' + (metric === 'alloc' ? 'Same memory' : 'Similar') + '</th><th scope="col" class="num">' + (metric === 'alloc' ? 'Typical allocation ratio<br>.NET 11 / .NET 10 <small>(non-zero pairs)</small>' : 'Typical time ratio<br>.NET 11 / .NET 10') + '</th>' + staleCol + '</tr></thead><tbody>' +
        rows.map(function (x) {
          var c = { R: 0, I: 0, U: 0 }, pairs = [];
          x.pairs.forEach(function (pr) {
            var a = pr.cells['net10.0'], b = pr.cells['net11.0'];
            if (!a || !b) return;
            var v = M.classify(a, b, metric); if (v) c[v]++;
            pairs.push([M.metricValue(b, metric), M.metricValue(a, metric)]);
          });
          var rs = M.ratioSummary(pairs);
          var main = rs.geomean !== null
            ? ratioText(rs.geomean, false, metric) + '<br><small>geomean of ' + num(rs.positive) + ' non-zero pair' + (rs.positive === 1 ? '' : 's') + '</small>'
            : rs.eliminated && !rs.introduced ? ratioText(0, false, metric) : 'n/a';
          var notes = M.ratioNotes(rs, metric);
          return '<tr><th scope="row"><a href="' + href('tfm', { s: x.suite, os: fixed, metric: metric }) + '">' + esc(M.shortSuite(x.suite)) + '</a></th><td class="num">' + num(c.R + c.I + c.U) + '</td>' +
            '<td class="num">' + num(c.I) + '</td><td class="num">' + num(c.R) + '</td><td class="num">' + num(c.U) + '</td><td class="num">' + main + notes.map(function (t) { return '<br><small>' + esc(t) + '</small>'; }).join('') + '</td>' + staleCell(x) + '</tr>';
        }).join('') + '</tbody></table></div><p class="hint">' + (metric === 'alloc'
          ? '\u201cTypical allocation ratio\u201d is the geometric mean of .NET 11 \u00F7 .NET 10 allocated bytes over the benchmarks that allocate on <em>both</em> runtimes (non-zero pairs only): below 1.00\u00D7 means .NET 11 allocates less. A benchmark whose allocations .NET 11 removed completely (ratio 0) is counted as an \u201celiminated allocation\u201d, one that allocates only on .NET 11 (0 B on .NET 10) as a \u201cnew allocation\u201d, and one that allocates nothing on either as \u201callocation-free on both\u201d; zero values do not fit a geometric mean, so they are listed next to it instead.'
          : '\u201cTypical time ratio\u201d is the geometric mean of .NET 11 \u00F7 .NET 10 mean time over the benchmarks of the suite with non-zero times on both runtimes: below 1.00\u00D7 means .NET 11 is faster. Pairs with a zero value do not fit a geometric mean and are counted separately.') + '</p>';
    }
    return '<div class="table-wrap"><table><caption>Summary by suite (' + esc(M.tfmLabel(fixed)) + ')</caption><thead><tr><th scope="col">Suite</th><th scope="col" class="num">Compared</th>' +
      values.map(function (o) { return '<th scope="col" class="num">' + (metric === 'alloc' ? 'Least memory' : 'Fastest') + ' on ' + esc(M.osLabel(o)) + '</th>'; }).join('') +
      values.map(function (o) { return '<th scope="col" class="num">' + esc(M.osLabel(o)) + ' typical</th>'; }).join('') + staleCol + '</tr></thead><tbody>' +
      rows.map(function (x) {
        var wins = {}, ratios = {}, undef = {}, n = 0;
        values.forEach(function (o) { wins[o] = 0; ratios[o] = []; undef[o] = 0; });
        x.pairs.forEach(function (pr) {
          var vals = values.map(function (o) { return pr.cells[o] ? M.metricValue(pr.cells[o], metric) : null; });
          var w = M.pickWinner(vals, values);
          if (!w) return;
          n++;
          w.winners.forEach(function (o) { wins[o]++; });
          values.forEach(function (o, i) { var rt = M.ratio(vals[i], w.best); if (rt !== null) ratios[o].push(rt); else if (M.isNum(vals[i])) undef[o]++; });
        });
        return '<tr><th scope="row"><a href="' + href('os', { s: x.suite, tfm: fixed, metric: metric }) + '">' + esc(M.shortSuite(x.suite)) + '</a></th><td class="num">' + num(n) + '</td>' +
          values.map(function (o) { return '<td class="num">' + num(wins[o]) + '</td>'; }).join('') +
          values.map(function (o) {
            var gm = M.geomean(ratios[o]);
            var note = undef[o] ? '<br><small>' + num(undef[o]) + (metric === 'alloc' ? ' allocate where<br>the best OS allocates 0\u00A0B' : ' n/a: best is 0') + '</small>' : '';
            return '<td class="num">' + (gm ? ratioText(gm, true) : 'n/a') + note + '</td>';
          }).join('') + staleCell(x) + '</tr>';
      }).join('') + '</tbody></table></div><p class="hint">\u201cTypical\u201d is the geometric mean of (' + (metric === 'alloc' ? 'allocated bytes' : 'mean time') + ' on that OS \u00F7 best value) per benchmark: 1.00\u00D7 means it was always the best' + (metric === 'alloc' ? ' (allocated the least; 0\u00A0B counts as best)' : '') + '. A winner needs at least two measurements; ties count for every tied OS; ratios against a best value of zero are not defined, so they are counted next to the typical value instead.</p>';
  }

  function ratioText(r, plain, metric) {
    var t = esc(M.fmtRatio(r));
    if (plain) return t;
    if (r === 0) return '<span class="good-text">' + t + '</span>';
    var w = M.ratioWords(metric), tone = M.ratioTone(r);
    if (tone === 'good') return '<span class="good-text">' + t + ' <small>(' + w.better + ')</small></span>';
    if (tone === 'bad') return '<span class="bad-text">' + t + ' <small>(' + w.worse + ')</small></span>';
    return t + ' <small>(' + w.same + ')</small>';
  }

  function viewAxis(p, axis) {
    var groups = state.latest.groups;
    var suites = state.index.suites;
    var metric = pick(p.get('metric'), ['mean', 'alloc'], 'mean');
    var scale = pick(p.get('scale'), ['linear', 'log'], 'linear');
    var other = axis === 'tfm' ? 'os' : 'tfm';
    var fixedVals = M.axisValues(groups, null, other);
    var fixed = pick(p.get(other), fixedVals, axis === 'tfm' ? 'ubuntu' : 'net11.0');
    var values = axis === 'tfm' ? M.TFM_ORDER.slice() : M.axisValues(groups, null, 'os');
    var colors = axis === 'tfm' ? M.TFM_COLOR : M.OS_COLOR;
    var label = axis === 'tfm' ? M.tfmLabel : M.osLabel;
    var title = axis === 'tfm' ? '.NET 10 vs .NET 11' : 'Cross-platform comparison';
    if (!suites.length) return Promise.resolve('<h1>' + title + '</h1>' + emptyState('No suites have been recorded yet.'));
    var s = pick(p.get('s'), suites, defaultSuite(suites));
    var intro = axis === 'tfm'
      ? 'The same benchmarks compiled for and run on .NET 10 (LTS) and .NET 11 (STS), on the same kind of machine, from the same commit and BenchmarkDotNet job. Bars that are shorter for .NET 11 mean the new runtime made that code faster.'
      : 'The same benchmarks with the same .NET version on Ubuntu, Windows and macOS runners, from the same commit and BenchmarkDotNet job. This compares whole machines \u2014 CPU, virtualisation and OS \u2014 not only operating systems: macOS runners are Apple Silicon (arm64), Ubuntu and Windows are x64 virtual machines.';
    var html = '<h1>' + title + '</h1><p class="lead">' + esc(intro) + '</p>' +
      '<form class="controls" aria-label="Comparison options" onsubmit="return false">' + sel('s', 'Suite', suiteOpts(suites), s) +
      (axis === 'tfm' ? sel('os', 'Operating system', osOpts(fixedVals.length ? fixedVals : ['ubuntu']), fixed) : sel('tfm', '.NET version', tfmOpts(fixedVals.length ? fixedVals : ['net11.0']), fixed)) +
      sel('metric', 'Metric', METRIC_OPTS, metric) + sel('scale', 'Scale', SCALE_OPTS, scale) + '</form><p class="hint">' + esc(metricHelp(metric)) + '</p>';

    html += '<section aria-labelledby="h-sum"><h2 id="h-sum">All suites at a glance</h2>' + (axisSummary(groups, axis, fixed, values, metric) || '<p class="hint">No comparable results yet.</p>') + '</section>';

    var cg = M.comparableGroups(groups, s, axis, fixed);
    var pairs = M.pairAcross(cg.fresh, s, axis, fixed);
    var present = values.filter(function (v) { return pairs.some(function (pr) { return pr.cells[v]; }); });
    var hw = cg.fresh.concat(cg.stale).sort(function (a, b) { return axis === 'os' ? M.sortOs(a.os, b.os) : M.sortTfm(a.tfm, b.tfm); });
    html += '<h2>' + esc(M.shortSuite(s)) + '</h2>';
    if (hw.length) {
      html += '<ul class="hw">' + hw.map(function (g) {
        var isStale = cg.stale.indexOf(g) >= 0;
        return '<li><strong>' + esc(label(g[axis])) + ':</strong> ' + esc([g.runtime, g.arch, g.cpu].filter(Boolean).join(' \u00B7 ')) +
          ' <small>(' + esc(M.fmtDate(g.timestamp)) + ', commit ' + esc(g.sha7 || '?') + ', ' + esc(g.job || '?') + ' job)</small>' +
          (isStale ? ' <span class="pill stale">older commit \u2014 not compared</span>' : '') + '</li>';
      }).join('') + '</ul>';
    }
    if (cg.stale.length) html += '<p class="notice">Excluded from this comparison because they were measured on a different commit or BenchmarkDotNet job than the newest result (commit ' + esc(cg.ref.sha7 || '?') + ', ' + esc(cg.ref.job || '?') + ' job): ' + esc(staleNote(cg.stale, axis)) + '. Differences between them would mix code changes with runtime or platform differences.</p>';
    if (!pairs.length) return Promise.resolve(html + emptyState('No comparable results for this suite yet.'));
    if (present.length < 2) html += '<p class="notice">Only ' + esc(present.map(label).join(', ')) + ' has comparable results for this suite so far, so there is nothing to compare against yet.</p>';
    var after = [];
    var types = M.uniq(pairs.map(function (pr) { return pr.type; }));
    types.forEach(function (t, i) {
      var tp = pairs.filter(function (pr) { return pr.type === t; });
      var data = {
        labels: tp.map(function (pr) { return pr.params ? pr.method + ' (' + pr.params + ')' : pr.method; }),
        datasets: present.map(function (v) {
          return { label: label(v), color: colors[v] || '#777', data: tp.map(function (pr) { return pr.cells[v] ? M.metricValue(pr.cells[v], metric) : null; }), errors: tp.map(function (pr) { return pr.cells[v] && metric !== 'alloc' ? pr.cells[v].error : null; }) };
        })
      };
      var id = 'cmp-' + i;
      var table = '<div class="table-wrap"><table><caption>' + esc(t) + '</caption><thead><tr><th scope="col">Benchmark</th>' +
        present.map(function (v) { return '<th scope="col" class="num">' + esc(label(v)) + '</th>'; }).join('') +
        (axis === 'tfm' ? '<th scope="col" class="num">.NET 11 vs .NET 10</th><th scope="col">Result</th>' : '<th scope="col">' + (metric === 'alloc' ? 'Least memory' : 'Fastest') + '</th>') + '</tr></thead><tbody>' +
        tp.map(function (pr) {
          var cellsHtml = present.map(function (v) { var r = pr.cells[v]; return '<td class="num">' + esc(r ? M.fmtMetric(M.metricValue(r, metric), metric) : 'n/a') + (r && metric !== 'alloc' && M.isNum(r.error) && r.error > 0 ? ' <small>\u00B1' + esc(M.fmtTime(r.error)) + '</small>' : '') + '</td>'; }).join('');
          var tail;
          if (axis === 'tfm') {
            var a = pr.cells['net10.0'], b = pr.cells['net11.0'];
            var pctText = a && b ? M.fmtChangePct(M.metricValue(b, metric), M.metricValue(a, metric), metric) : 'n/a';
            var v = a && b ? M.classify(a, b, metric) : null;
            var word = v === 'I' ? 'Faster on .NET 11' : v === 'R' ? 'Slower on .NET 11' : v === 'U' ? 'Similar' : 'n/a';
            tail = '<td class="num">' + esc(pctText) + '</td><td>' + (v ? badge(v, metric === 'alloc' ? M.ALLOC_VERDICT : null, metric === 'alloc' ? (v === 'I' ? 'Less memory on .NET 11' : v === 'R' ? 'More memory on .NET 11' : 'Same memory') : word) : 'n/a') + '</td>';
          } else {
            var w = M.pickWinner(present.map(function (o) { return pr.cells[o] ? M.metricValue(pr.cells[o], metric) : null; }), present);
            tail = '<td>' + esc(w ? w.winners.map(M.osLabel).join(' / ') + (w.winners.length > 1 ? ' (tie)' : '') : 'n/a') + '</td>';
          }
          return '<tr><th scope="row">' + idHtml(M.caseLabel(pr)) + '</th>' + cellsHtml + tail + '</tr>';
        }).join('') + '</tbody></table></div>';
      html += '<section class="bench" aria-labelledby="h-' + id + '"><h3 id="h-' + id + '">' + esc(t) + '</h3>' +
        chartBox(id, barHeight(data), title + ': ' + t) + '<details open><summary>Table: ' + esc(t) + '</summary>' + table + '</details></section>';
      after.push(function () { barChart(id, data, metric, scale); });
    });
    return Promise.resolve({ html: html, after: after });
  }

  // ------------------------------------------------------------------ trends

  function keyLabel(key) {
    var k = M.splitCaseKey(key);
    return k.type + '.' + k.method + (k.params ? ' (' + k.params + ')' : '');
  }

  function viewTrends(p) {
    var suites = state.index.suites;
    if (!suites.length) return Promise.resolve('<h1>Trends</h1>' + emptyState('No suites have been recorded yet.'));
    var s = pick(p.get('s'), suites, defaultSuite(suites));
    var metric = pick(p.get('metric'), ['mean', 'alloc'], 'mean');
    return loadTrend(s).then(function (trend) {
      var keys = Object.keys(trend.series || {}).sort();
      var k = pick(p.get('k'), keys, keys[0]);
      var opts = keys.map(function (key) { return { value: key, label: keyLabel(key) }; });
      var html = '<h1>Trends</h1><p class="lead">How one benchmark evolved across all recorded runs. One line per OS; solid lines are .NET 11, dashed lines .NET 10; a different BenchmarkDotNet job gets its own line. ' +
        'Expect some wobble from run to run on shared CI machines \u2014 look for lasting steps rather than single spikes. Smoke-test (dry) and superseded runs are not included.</p>' +
        '<form class="controls" aria-label="Trend options" onsubmit="return false">' + sel('s', 'Suite', suiteOpts(suites), s) +
        sel('k', 'Benchmark', opts.length ? opts : [{ value: '', label: 'none' }], k || '') + sel('metric', 'Metric', METRIC_OPTS, metric) + '</form>';
      if (!k) return html + emptyState('No successful measurements have been recorded for this suite yet: every leg failed or only smoke-test (dry) runs exist. The Changes page lists the failures.');
      var data = M.trendData(trend, k, metric);
      if (data.runs.length < 2) html += '<p class="notice">Only one run has been recorded for this suite so far; the trend becomes meaningful after a few runs.</p>';
      html += chartBox('trend', 380, 'Trend of ' + keyLabel(k) + ' across runs');
      html += '<details><summary>Table: values per run</summary><div class="table-wrap"><table><caption>' + esc(keyLabel(k)) + '</caption><thead><tr><th scope="col">Run</th>' +
        data.datasets.map(function (d) { return '<th scope="col" class="num">' + esc(d.label) + '</th>'; }).join('') + '</tr></thead><tbody>' +
        data.labels.map(function (l, i) {
          return '<tr><th scope="row">' + esc(l) + '</th>' + data.datasets.map(function (d) { return '<td class="num">' + esc(d.data[i] === null ? '\u2014' : M.fmtMetric(d.data[i], metric)) + '</td>'; }).join('') + '</tr>';
        }).join('') + '</tbody></table></div></details>';
      return {
        html: html,
        after: [function () {
          var el = document.getElementById('trend');
          if (!el || !window.Chart) return;
          state.charts.push(new Chart(el, {
            type: 'line',
            data: {
              labels: data.labels,
              datasets: data.datasets.map(function (d) {
                return { label: d.label, data: d.data, errors: d.errors, borderColor: d.color, backgroundColor: d.color, borderDash: d.dashed ? [6, 4] : [], pointRadius: 3, pointHoverRadius: 5, spanGaps: true, tension: 0 };
              })
            },
            options: {
              responsive: true, maintainAspectRatio: false, interaction: { mode: 'nearest', intersect: false },
              scales: {
                y: { beginAtZero: metric === 'alloc', title: { display: true, text: (metric === 'alloc' ? 'Allocated per operation' : 'Mean time per operation') + ' \u2014 lower is better' }, ticks: { callback: function (v) { return M.fmtMetric(Number(v), metric); } } },
                x: { title: { display: true, text: 'Run (date and commit)' } }
              },
              plugins: {
                legend: { labels: { usePointStyle: true, pointStyle: 'line' } },
                tooltip: { callbacks: { label: function (ctx) { var err = ctx.dataset.errors[ctx.dataIndex]; return ctx.dataset.label + ': ' + M.fmtMetric(ctx.raw, metric) + (metric !== 'alloc' && M.isNum(err) && err > 0 ? ' \u00B1 ' + M.fmtTime(err) : ''); } } }
              }
            }
          }));
        }]
      };
    });
  }

  // ------------------------------------------------------------------ changes

  var CHART_TOP = 12;

  function viewChanges(p) {
    var runs = state.index.runs;
    if (!runs.length) return Promise.resolve('<h1>Changes</h1>' + emptyState('No runs yet.'));
    var runId = pick(p.get('run'), runs.map(function (r) { return r.id; }), headlineEntry().id);
    var entry = runs.filter(function (r) { return r.id === runId; })[0];
    return loadRun(entry).then(function (run) {
      var all = M.flatten(run.groups);
      var metric = pick(p.get('metric'), ['mean', 'alloc'], 'mean');
      var scale = pick(p.get('scale'), ['log', 'linear'], 'log');
      var vField = metric === 'alloc' ? 'va' : 'v';
      var vf = pick(p.get('v'), ['changed', 'R', 'I', 'U', 'N', 'X', 'all'], 'changed');
      var suites = M.uniq(all.map(function (r) { return r.suite; })).sort();
      var s = pick(p.get('s'), ['all'].concat(suites), 'all');
      var oses = M.uniq(all.map(function (r) { return r.os; })).sort(M.sortOs);
      var os = pick(p.get('os'), ['all'].concat(oses), 'all');
      var tfms = M.uniq(all.map(function (r) { return r.tfm; })).sort(M.sortTfm);
      var tfm = pick(p.get('tfm'), ['all'].concat(tfms), 'all');
      var q = p.get('q') || '';
      var V = metric === 'alloc' ? M.ALLOC_VERDICT : M.VERDICT;

      var html = '<h1>Changes vs previous run</h1><p class="lead">Every measurement of the selected run next to the most recent earlier result for the same benchmark, OS, .NET version and BenchmarkDotNet job. ' +
        'Flagged rows changed by more than the noise band (the larger of 5% and twice the relative error); ' + badge('U') + ' rows did not.</p>' +
        '<form class="controls" aria-label="Filters" onsubmit="return false">' +
        sel('run', 'Run', runs.map(function (r) { return { value: r.id, label: M.fmtDate(r.timestamp) + ' \u00B7 ' + r.sha7 + ' \u00B7 ' + (r.job || '') + (r.runAttempt > 1 ? ' \u00B7 attempt ' + r.runAttempt : '') + (r.smoke ? ' (smoke test)' : '') + (r.superseded ? ' (superseded)' : '') + (r.sample ? ' (sample)' : '') }; }), runId) +
        sel('metric', 'Compare', [{ value: 'mean', label: 'Time' }, { value: 'alloc', label: 'Allocated memory' }], metric) +
        sel('v', 'Show', [{ value: 'changed', label: 'Slower or faster' }, { value: 'R', label: V.R.label + ' only' }, { value: 'I', label: V.I.label + ' only' }, { value: 'U', label: 'Within noise / same' }, { value: 'N', label: 'New' }, { value: 'X', label: 'Unavailable' }, { value: 'all', label: 'Everything' }], vf) +
        sel('s', 'Suite', [{ value: 'all', label: 'All suites' }].concat(suiteOpts(suites)), s) +
        sel('os', 'OS', [{ value: 'all', label: 'All' }].concat(osOpts(oses)), os) +
        sel('tfm', '.NET', [{ value: 'all', label: 'All' }].concat(tfmOpts(tfms)), tfm) +
        sel('scale', 'Chart scale', [{ value: 'log', label: 'Logarithmic' }, { value: 'linear', label: 'Linear' }], scale) +
        '<div class="field grow"><label for="q">Search benchmarks</label><input id="q" name="q" type="search" autocomplete="off" spellcheck="false" placeholder="e.g. Serialize\u2026" value="' + esc(q) + '"></div>' +
        '</form>';
      if (entry.smoke) html += '<p class="notice">This is a <strong>smoke-test</strong> run (BenchmarkDotNet <em>dry</em> job: one iteration). It is compared only with earlier smoke-test runs and is not used for the latest results, trends or as a baseline.</p>';
      if (entry.superseded) html += '<p class="notice">This attempt was <strong>superseded</strong> by a later attempt of the same workflow run (<a href="' + href('changes', { run: entry.superseded }) + '">' + esc(entry.superseded) + '</a>) and is not used as a baseline.</p>';
      html += '<p id="change-count" class="hint" role="status" aria-live="polite"></p><div id="change-chart"></div><div id="change-table"></div>';

      if ((run.failures || []).length) {
        html += '<section aria-labelledby="h-fail"><h2 id="h-fail">Failed, partial or missing legs in this run</h2><ul class="fails">' +
          run.failures.map(function (f) { return '<li><strong>' + esc(M.shortSuite(f.suite)) + '</strong> on ' + esc(M.osLabel(f.os) + ' \u00B7 ' + M.tfmLabel(f.tfm)) + ': ' + esc(f.message || f.stage) + '</li>'; }).join('') + '</ul></section>';
      }

      function filtered(query) {
        var ql = query.trim().toLowerCase();
        var rows = all.filter(function (r) {
          var v = r[vField];
          if (vf === 'changed' ? !(v === 'R' || v === 'I') : vf !== 'all' && v !== vf) return false;
          if (s !== 'all' && r.suite !== s) return false;
          if (os !== 'all' && r.os !== os) return false;
          if (tfm !== 'all' && r.tfm !== tfm) return false;
          if (ql && (r.suite + ' ' + M.caseLabel(r, true)).toLowerCase().indexOf(ql) < 0) return false;
          return true;
        }).map(function (r) {
          var cur = metric === 'alloc' ? r.alloc : r.mean, prev = metric === 'alloc' ? r.prevAlloc : r.prevMean;
          return { r: r, cur: cur, prev: prev, pct: M.deltaPct(cur, prev) };
        });
        rows.sort(function (a, b) {
          var pa = a.pct === null ? -1 : Math.abs(a.pct), pb = b.pct === null ? -1 : Math.abs(b.pct);
          return pb - pa || M.caseLabel(a.r, true).localeCompare(M.caseLabel(b.r, true));
        });
        return rows;
      }

      var changeChart = null;
      function renderChart(rows) {
        var box = document.getElementById('change-chart');
        if (!box) return;
        if (changeChart) { changeChart.destroy(); state.charts = state.charts.filter(function (c) { return c !== changeChart; }); changeChart = null; }
        var top = rows.filter(function (x) { return M.isNum(x.prev) && M.isNum(x.cur) && x.pct !== null; }).slice(0, CHART_TOP);
        if (!top.length) { box.innerHTML = ''; return; }
        var fullLabels = top.map(function (x) {
          return [M.shortSuite(x.r.suite) + ' \u00B7 ' + M.caseLabel(x.r, false), M.osLabel(x.r.os) + ' \u00B7 ' + M.tfmLabel(x.r.tfm) + ' \u00B7 ' + M.fmtPct(x.pct)];
        });
        var data = {
          labels: fullLabels,
          fullLabels: fullLabels,
          datasets: [
            { label: 'Previous run', color: '#7F7F7F', data: top.map(function (x) { return x.prev; }), errors: top.map(function () { return null; }) },
            { label: 'This run', color: '#0072B2', data: top.map(function (x) { return x.cur; }), errors: top.map(function (x) { return metric === 'alloc' ? null : x.r.error; }) }
          ]
        };
        var what = metric === 'alloc' ? 'allocated memory per operation' : 'mean time per operation';
        var caption = 'Before and after: the ' + top.length + ' largest relative changes matching the filters (' + what + (scale === 'log' ? ', logarithmic scale' : '') + '). Grey bars are the previous run, blue bars this run.';
        box.innerHTML = '<figure class="change-fig" aria-labelledby="change-fig-cap"><figcaption id="change-fig-cap" class="hint">' + esc(caption) + ' The table below lists the same numbers.</figcaption>' +
          chartBox('change-bars', Math.max(220, top.length * 46 + 90), caption) + '</figure>';
        if (box.querySelector('.chart-box').clientWidth < 480) {
          data.labels = top.map(function (x, i) { return [M.caseLabel(x.r, false), fullLabels[i][1]]; });
        }
        changeChart = barChart('change-bars', data, metric, scale);
      }

      var limit = 200;
      function renderTable(query) {
        var rows = filtered(query);
        var count = document.getElementById('change-count');
        var box = document.getElementById('change-table');
        if (!box) return;
        count.textContent = rows.length + ' of ' + all.length + ' measurements match.';
        renderChart(rows);
        if (!rows.length) { box.innerHTML = emptyState('Nothing matches these filters.'); return; }
        var shown = rows.slice(0, limit);
        box.innerHTML = '<div class="table-wrap"><table class="changes"><caption class="sr-only">Previous vs current results</caption><thead><tr>' +
          '<th scope="col">Suite</th><th scope="col">Benchmark</th><th scope="col">Platform</th><th scope="col" class="num">Previous</th><th scope="col" class="num">Current</th>' +
          '<th scope="col" class="num">\u0394</th><th scope="col" class="num">\u0394 %</th><th scope="col" class="num">Noise band</th><th scope="col">Result</th></tr></thead><tbody>' +
          shown.map(function (x) {
            var r = x.r, d = M.isNum(x.cur) && M.isNum(x.prev) ? x.cur - x.prev : null;
            return '<tr><td>' + esc(M.shortSuite(r.suite)) + '</td><th scope="row">' + idHtml(M.caseLabel(r, true)) + '</th><td>' + esc(M.osLabel(r.os) + ' \u00B7 ' + M.tfmLabel(r.tfm)) + '</td>' +
              '<td class="num">' + esc(M.isNum(x.prev) ? M.fmtMetric(x.prev, metric) : '\u2014') + '</td><td class="num">' + esc(M.fmtMetric(x.cur, metric)) + '</td>' +
              '<td class="num">' + esc(d === null ? '\u2014' : metric === 'alloc' ? M.fmtSignedBytes(d) : M.fmtSignedTime(d)) + '</td><td class="num">' + esc(d === null ? '\u2014' : M.fmtChangePct(x.cur, x.prev, metric)) + '</td>' +
              '<td class="num">' + esc(metric === 'alloc' ? (M.isNum(x.prev) ? '\u00B15% / 16 B' : '\u2014') : (M.isNum(r.thr) ? '\u00B1' + r.thr + '%' : '\u2014')) + '</td><td>' + badge(r[vField], V) + '</td></tr>';
          }).join('') + '</tbody></table></div>' +
          (rows.length > limit ? '<p><button type="button" id="more">Show ' + num(Math.min(200, rows.length - limit)) + ' more (' + num(rows.length - limit) + ' hidden)</button></p>' : '');
        var more = document.getElementById('more');
        if (more) more.addEventListener('click', function () { limit += 200; renderTable(query); var m = document.getElementById('more'); if (m) m.focus(); });
      }

      return {
        html: html,
        after: [function () {
          renderTable(q);
          var input = document.getElementById('q');
          var timer = null;
          input.addEventListener('input', function () {
            clearTimeout(timer);
            timer = setTimeout(function () {
              limit = 200;
              var params = paramsObject(parseHash().params); params.q = input.value;
              history.replaceState(null, '', hashFor('changes', params));
              renderTable(input.value);
            }, 150);
          });
        }]
      };
    });
  }

  // ------------------------------------------------------------------ about

  function viewAbout() {
    var idx = state.index;
    var html = '<h1>About this data</h1>' +
      '<p class="lead">The numbers come from the <code>Benchmarks</code> GitHub Actions workflow, which runs every benchmark project with BenchmarkDotNet on each push to <code>master</code>, every week, and on demand.</p>' +
      readingGuide(false) +
      '<section aria-labelledby="h-method"><h2 id="h-method">How a run works</h2><ol>' +
      '<li>Every suite (a project under <code>src/main</code>) is built and run for <code>net10.0</code> and <code>net11.0</code> on <code>ubuntu-latest</code>, <code>windows-latest</code> and <code>macos-latest</code>. A leg fails when BenchmarkDotNet produced no JSON report or a benchmark case has no statistics.</li>' +
      '<li>BenchmarkDotNet writes a JSON report; a small script converts it to compact records and commits them to ' + link(REPO + '/tree/master/docs/data', '<code>docs/data</code>') + '. Planned legs that uploaded nothing are recorded as missing.</li>' +
      '<li>Each measurement is compared with the most recent earlier result for the same benchmark, parameters, OS, .NET version and BenchmarkDotNet job. Runs are ordered by their trigger time, so re-running an old workflow run slots it into history and re-compares the runs after it.</li>' +
      '<li>This site is redeployed with the new data. Raw BenchmarkDotNet output is kept as workflow artifacts for 3 days (the repository\u2019s artifact-retention limit).</li></ol>' +
      '<p>Run a suite yourself:</p><pre><code>dotnet run -c Release -f net11.0 --project src/main/Benchmarks.Enum -- --filter \'*\' --job short</code></pre></section>' +
      '<section aria-labelledby="h-files"><h2 id="h-files">Data files</h2><ul>' +
      '<li>' + link(state.base + 'index.json', 'index.json') + ' \u2014 every run with metadata and counts</li>' +
      '<li>' + link(state.base + 'latest.json', 'latest.json') + ' \u2014 newest comparable result per suite, OS and .NET version</li>' +
      '<li><code>runs/&lt;timestamp&gt;_&lt;commit&gt;_r&lt;run&gt;a&lt;attempt&gt;.json</code> \u2014 one file per workflow run attempt; <code>trends/&lt;suite&gt;.json</code> \u2014 history per benchmark</li></ul>' +
      '<p>' + num(idx.runs.length) + ' ' + plural(idx.runs.length, 'run', 'runs') + ' recorded' + (idx.updated ? ', last updated ' + esc(M.fmtDate(idx.updated)) : '') + '.</p></section>';
    return Promise.resolve(html);
  }

  // ------------------------------------------------------------------ router

  var VIEWS = {
    overview: { title: 'Overview', fn: viewOverview },
    suite: { title: 'Suites', fn: viewSuite },
    tfm: { title: '.NET 10 vs 11', fn: function (p) { return viewAxis(p, 'tfm'); } },
    os: { title: 'Platforms', fn: function (p) { return viewAxis(p, 'os'); } },
    trends: { title: 'Trends', fn: viewTrends },
    changes: { title: 'Changes', fn: viewChanges },
    about: { title: 'About', fn: viewAbout }
  };

  var renderSeq = 0;
  function render(opts) {
    opts = opts || {};
    var route = parseHash();
    var view = Object.prototype.hasOwnProperty.call(VIEWS, route.name) ? VIEWS[route.name] : VIEWS.overview;
    var seq = ++renderSeq;
    var focusId = opts.focusId || null;
    document.querySelectorAll('nav.primary a').forEach(function (a) {
      var target = (a.getAttribute('href') || '').replace(/^#\/?/, '') || 'overview';
      if (Object.prototype.hasOwnProperty.call(VIEWS, route.name) ? target === route.name : target === 'overview') a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    document.title = view.title + ' \u00B7 Curious Benchmarks results';
    main.setAttribute('aria-busy', 'true');
    return Promise.resolve(view.fn(route.params)).then(function (res) {
      if (seq !== renderSeq) return;
      destroyCharts();
      var html = typeof res === 'string' ? res : res.html;
      main.innerHTML = html; // every data value in html was escaped by esc()/num()/link()
      main.removeAttribute('aria-busy');
      bindControls(route);
      (res && res.after || []).forEach(function (f) { f(); });
      makeScrollRegionsFocusable();
      if (focusId) { var el = document.getElementById(focusId); if (el) el.focus(); }
      else if (opts.fromNav) { var h1 = main.querySelector('h1'); if (h1) { h1.setAttribute('tabindex', '-1'); h1.focus({ preventScroll: false }); } }
    }).catch(function (err) {
      if (seq !== renderSeq) return;
      main.removeAttribute('aria-busy');
      main.innerHTML = '<h1>Something went wrong</h1><p class="notice">' + esc(err && err.message || err) + '</p>';
      if (window.console) console.warn(err);
    });
  }

  // Horizontally scrollable tables must be reachable by keyboard (WCAG 2.1.1).
  function makeScrollRegionsFocusable() {
    main.querySelectorAll('.table-wrap').forEach(function (w) {
      if (w.scrollWidth > w.clientWidth + 2) {
        w.setAttribute('tabindex', '0');
        w.setAttribute('role', 'region');
        var cap = w.querySelector('caption');
        w.setAttribute('aria-label', (cap && cap.textContent) || 'Scrollable table');
      }
    });
  }

  function bindControls(route) {
    main.querySelectorAll('select[data-param]').forEach(function (el) {
      el.addEventListener('change', function () {
        var params = paramsObject(parseHash().params);
        params[el.getAttribute('data-param')] = el.value;
        if (el.id === 's') delete params.k;
        history.replaceState(null, '', hashFor(route.name, params));
        render({ focusId: el.id });
      });
    });
  }

  function init() {
    chartTheme();
    if (window.matchMedia) {
      var mq = window.matchMedia('(prefers-color-scheme: dark)');
      var onThemeChange = function () {
        chartTheme();
        state.charts.forEach(function (c) {
          // Chart.js caches resolved scale colours when creating the chart.
          Object.keys(c.options.scales).forEach(function (id) {
            var scale = c.options.scales[id];
            scale.ticks.color = scale.title.color = Chart.defaults.color;
            scale.grid.color = scale.border.color = Chart.defaults.borderColor;
          });
          c.update();
        });
      };
      if (mq.addEventListener) mq.addEventListener('change', onThemeChange);
      else if (mq.addListener) mq.addListener(onThemeChange);
    }
    window.addEventListener('hashchange', function () { render({ fromNav: true }); });
    detectBase().then(function (index) {
      state.index = M.sanitizeIndex(index);
      reportIssues('index.json', state.index.issues);
      return fetchJson('latest.json');
    }).then(function (latest) {
      state.latest = M.normalize(latest);
      reportIssues('latest.json', state.latest.issues);
      if (state.index.runs.some(function (r) { return r.sample; })) {
        banner.innerHTML = '<div class="wrap"><strong>Sample data.</strong> These results were generated locally to demonstrate the dashboard. They are replaced automatically by the first real CI run.</div>';
        banner.hidden = false;
      }
      render();
    }).catch(function (err) {
      main.innerHTML = '<h1>Results unavailable</h1><p class="notice">' + esc(err && err.message || err) + '</p><p>If you are previewing locally, serve the repository root (for example <code>python -m http.server</code>) and open <code>/site/</code>.</p>';
    });
  }

  init();
})();
