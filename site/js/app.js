/*
 * Curious Benchmarks dashboard - views, routing and charts.
 * Plain browser JavaScript; depends on Chart.js (vendor/chart.umd.min.js) and js/model.js.
 *
 * Security: every value read from data/*.json is untrusted. Files are validated by model.js
 * (sanitizeIndex / normalize / sanitizeTrend / sanitizeCatalog) on load, every interpolation into HTML goes
 * through esc() (text) or num() (counts), links go through link() which only allows https: and same-origin
 * relative URLs, and the data location can only be overridden on a localhost preview.
 */
(function () {
  'use strict';

  var M = window.CBModel;
  var REPO = 'https://github.com/antomys/CuriousBenchmarks';
  var main = document.getElementById('main');
  var banner = document.getElementById('banner');
  var state = { base: null, index: null, latest: null, runs: {}, trends: {}, charts: [], catalog: null, catalogPromise: null };

  // ------------------------------------------------------------------ utilities

  function esc(s) {
    return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /** A count for HTML output: finite numbers only, everything else renders as 0. */
  function num(x) { return M.isNum(x) ? esc(String(x)) : '0'; }

  function plural(n, one, many) { return n === 1 ? one : many; }

  /** Exact identifier with soft line breaks after the dots (still copies as one string). */
  function idHtml(text) {
    return esc(text).replace(/\./g, '.<wbr>').replace(/\(/g, '<wbr>(');
  }

  /** Link with an allow-listed URL (https: or same-origin relative); otherwise plain content. */
  function link(url, innerHtml, cls) {
    var u = M.safeUrl(url);
    return u ? '<a href="' + esc(u) + '"' + (cls ? ' class="' + esc(cls) + '"' : '') + '>' + innerHtml + '</a>' : innerHtml;
  }

  function cssVar(name, fallback) { return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback; }

  /** #rrggbb + alpha -> rgba() (other colour syntaxes are returned unchanged). */
  function alpha(color, a) {
    var m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color || '');
    return m ? 'rgba(' + parseInt(m[1], 16) + ',' + parseInt(m[2], 16) + ',' + parseInt(m[3], 16) + ',' + a + ')' : color;
  }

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

  /**
   * data/catalog.json (generated at build time from src/main) holds summaries and code snippets for the
   * benchmark cards. Optional: without it (e.g. a preview of the raw repository) names stay readable labels.
   */
  function loadCatalog() {
    if (!state.catalogPromise) {
      state.catalogPromise = fetch(state.base + 'catalog.json', { cache: 'no-cache' })
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (raw) {
          state.catalog = M.sanitizeCatalog(raw);
          if (raw) reportIssues('catalog.json', state.catalog.issues);
          return state.catalog;
        }, function () { state.catalog = M.sanitizeCatalog(null); return state.catalog; });
    }
    return state.catalogPromise;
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
    return '<span class="badge ' + esc(v.cls) + '" title="' + esc(v.long || v.label) + '">' + esc(extra || v.label) + '</span>';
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

  function suiteOpts(suites) { return suites.map(function (s) { return { value: s, label: M.suiteTitle(state.catalog, s) }; }); }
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
  function metricName(metric) { return metric === 'alloc' ? 'Allocated' : 'Mean'; }

  function commitLink(sha, sha7) {
    if (!sha7) return '';
    var code = '<code>' + esc(sha7) + '</code>';
    return sha ? link(REPO + '/commit/' + encodeURIComponent(sha), code) : code;
  }

  /** "\u00B1 1.23" as quiet text (a value already in the column's unit). */
  function errHtml(text) { return text ? ' <small class="err">\u00B1\u00A0' + esc(text) + '</small>' : ''; }

  // ------------------------------------------------------------------ benchmark names and cards

  /** The focusable name that opens the source card (what the benchmark does, its code, its exact identifier). */
  function benchButton(r, text) {
    return '<button type="button" class="bn-title" aria-expanded="false" data-s="' + esc(r.suite) + '" data-t="' + esc(r.type) + '" data-m="' + esc(r.method) + '">' + esc(text) + '</button>';
  }

  /**
   * Readable benchmark name: the curated label (trigger for the source card) with parameters as quiet meta.
   * The exact Class.Method identifier lives in the card, not on the page.
   * opts.suite: the class title above it; opts.meta: an extra quiet line (e.g. "Windows \u00B7 .NET 11");
   * opts.hideParams: parameters are already in the heading.
   */
  function benchHtml(r, opts) {
    opts = opts || {};
    var l = M.benchLabel(r, state.catalog);
    return '<span class="bn">' +
      (opts.suite ? '<span class="bn-suite">' + esc(M.classInfo(state.catalog, r.suite, r.type).title) + '</span>' : '') +
      '<span class="bn-line">' + benchButton(r, l.title) +
      (l.params && !opts.hideParams ? ' <span class="bn-params">' + esc(l.params) + '</span>' : '') + '</span>' +
      (opts.meta ? '<span class="bn-meta">' + esc(opts.meta) + '</span>' : '') + '</span>';
  }

  var CS_KEYWORDS = /^(?:abstract|as|async|await|base|bool|break|byte|case|catch|char|checked|class|const|continue|decimal|default|delegate|do|double|else|enum|event|explicit|extern|false|finally|fixed|float|for|foreach|get|goto|if|implicit|in|init|int|interface|internal|is|lock|long|nameof|namespace|new|not|null|object|operator|out|override|params|partial|private|protected|public|readonly|record|ref|required|return|sbyte|sealed|set|short|sizeof|stackalloc|static|string|struct|switch|this|throw|true|try|typeof|uint|ulong|unchecked|unsafe|ushort|using|var|virtual|void|volatile|when|where|while|with|yield|and|or)$/;

  /** Restrained C# colouring: keywords, strings, comments and numbers only. Returns escaped HTML. */
  function highlight(code) {
    var re = /(\/\/[^\n]*)|(\$?@?"(?:[^"\\\n]|\\.|"")*"|'(?:[^'\\\n]|\\.)')|(\b\d[\d_]*(?:\.\d+)?[fFdDmMuUlL]*\b)|([A-Za-z_]\w*)/g;
    var out = '', last = 0, m;
    while ((m = re.exec(code))) {
      out += esc(code.slice(last, m.index));
      if (m[1]) out += '<span class="c">' + esc(m[1]) + '</span>';
      else if (m[2]) out += '<span class="s">' + esc(m[2]) + '</span>';
      else if (m[3]) out += '<span class="n">' + esc(m[3]) + '</span>';
      else out += CS_KEYWORDS.test(m[4]) ? '<span class="k">' + esc(m[4]) + '</span>' : esc(m[4]);
      last = re.lastIndex;
    }
    return out + esc(code.slice(last));
  }

  var tip = { el: null, trigger: null, pinned: false, showTimer: 0, hideTimer: 0, suppressFocus: false };

  function tipElement() {
    if (!tip.el) {
      tip.el = document.createElement('div');
      tip.el.id = 'bench-tip';
      tip.el.className = 'tip';
      tip.el.setAttribute('role', 'group'); // a non-modal disclosure card (it holds links), not a tooltip
      tip.el.setAttribute('aria-label', 'Benchmark source');
      tip.el.hidden = true;
    }
    return tip.el;
  }

  function fileOf(p, line) { return p ? p.split('/').pop() + (line ? ':' + line : '') : ''; }

  function tipContent(trigger) {
    var r = { suite: trigger.getAttribute('data-s'), type: trigger.getAttribute('data-t'), method: trigger.getAttribute('data-m') };
    var id = '<p class="tip-id"><code>' + idHtml(r.type + '.' + r.method) + '</code></p>';
    if (!state.catalog) return id + '<p class="tip-note">Loading the source\u2026</p>';
    var hit = M.catalogEntry(state.catalog, r.suite, r.type, r.method);
    if (!hit) return id + '<p class="tip-note">No notes for this benchmark yet.</p>';
    var e = hit.entry;
    var html = '<p class="tip-title">' + esc(e.title) + '</p>' + id;
    if (e.summary) html += '<p class="tip-sum" id="bench-tip-sum">' + esc(e.summary) + '</p>';
    if (e.code) html += '<pre class="tip-code"><code>' + highlight(e.code) + '</code></pre>';
    if (e.serviceCode) {
      var surl = M.sourceUrl(state.catalog, e.serviceSourcePath, e.serviceLine);
      html += '<p class="tip-label">Calls ' + link(surl, '<code>' + esc(e.serviceName || 'service method') + '</code>') + '</p>' +
        '<pre class="tip-code"><code>' + highlight(e.serviceCode) + '</code></pre>';
    }
    var url = M.sourceUrl(state.catalog, e.sourcePath, e.line);
    if (url) html += '<p class="tip-foot">' + link(url, 'View source') + '<span>' + esc(fileOf(e.sourcePath, e.line)) + '</span></p>';
    return html;
  }

  function placeTip() {
    var el = tip.el, t = tip.trigger;
    if (!el || !t || el.hidden) return;
    if (!document.contains(t)) { hideTip(false); return; }
    var r = t.getBoundingClientRect();
    var vw = document.documentElement.clientWidth, vh = window.innerHeight, m = 8;
    el.style.maxWidth = Math.min(560, vw - 2 * m) + 'px';
    el.style.maxHeight = Math.max(160, Math.min(520, vh - 2 * m)) + 'px';
    var w = el.offsetWidth, h = el.offsetHeight;
    var left = Math.min(Math.max(m, r.left), Math.max(m, vw - w - m));
    var below = r.bottom + 8, above = r.top - 8 - h;
    var top = below + h <= vh - m || above < m ? below : above;
    if (top + h > vh - m) top = Math.max(m, vh - m - h);
    el.style.left = Math.round(left) + 'px';
    el.style.top = Math.round(top) + 'px';
  }

  var placeQueued = false;
  function placeTipSoon() {
    if (placeQueued || !tip.el || tip.el.hidden) return;
    placeQueued = true;
    requestAnimationFrame(function () { placeQueued = false; placeTip(); });
  }

  function showTip(trigger, pinned) {
    clearTimeout(tip.showTimer); clearTimeout(tip.hideTimer);
    var el = tipElement();
    if (tip.trigger && tip.trigger !== trigger) tipAria(tip.trigger, false);
    var same = tip.trigger === trigger && !el.hidden;
    tip.trigger = trigger;
    tip.pinned = !!pinned || (same && tip.pinned);
    if (!same) {
      // Lives in <body> (never inside the row header); Tab from the trigger is routed into it by the keydown handler.
      if (el.parentNode !== document.body) document.body.appendChild(el);
      el.classList.remove('open');
      el.innerHTML = tipContent(trigger);
      el.hidden = false;
      tipAria(trigger, true);
      placeTip();
      void el.offsetWidth; // start the fade from the closed state
      el.classList.add('open');
    }
    if (!state.catalog) {
      loadCatalog().then(function () {
        if (tip.trigger === trigger && !el.hidden) { el.innerHTML = tipContent(trigger); tipAria(trigger, true); placeTip(); }
      });
    }
  }

  /** Disclosure state on the trigger; aria-describedby points only at the one-line summary, never the whole card. */
  function tipAria(t, open) {
    t.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (open) {
      t.setAttribute('aria-controls', 'bench-tip');
      if (tip.el && tip.el.querySelector('#bench-tip-sum')) t.setAttribute('aria-describedby', 'bench-tip-sum'); else t.removeAttribute('aria-describedby');
    } else { t.removeAttribute('aria-controls'); t.removeAttribute('aria-describedby'); }
  }

  function tipFocusables() { return tip.el ? Array.prototype.slice.call(tip.el.querySelectorAll('a[href], button')) : []; }

  function hideTip(returnFocus) {
    clearTimeout(tip.showTimer); clearTimeout(tip.hideTimer);
    if (!tip.el || tip.el.hidden) return;
    var t = tip.trigger;
    tip.el.hidden = true;
    tip.el.classList.remove('open');
    tip.trigger = null; tip.pinned = false;
    if (t) {
      tipAria(t, false);
      if (returnFocus && document.contains(t)) { tip.suppressFocus = true; t.focus(); tip.suppressFocus = false; }
    }
  }

  function triggerOf(node) { return node && node.closest ? node.closest('.bn-title') : null; }
  function inTip(node) { return !!(tip.el && node && tip.el.contains(node)); }

  function bindTips() {
    document.addEventListener('mouseover', function (e) {
      var t = triggerOf(e.target);
      if (t) {
        clearTimeout(tip.hideTimer);
        if (tip.trigger === t && !tip.el.hidden) return;
        clearTimeout(tip.showTimer);
        tip.showTimer = setTimeout(function () { showTip(t, false); }, 120);
      } else if (inTip(e.target)) clearTimeout(tip.hideTimer);
    });
    document.addEventListener('mouseout', function (e) {
      if (!triggerOf(e.target) && !inTip(e.target)) return;
      var to = e.relatedTarget;
      if (inTip(to) || (tip.trigger && to && tip.trigger.contains(to))) return;
      clearTimeout(tip.showTimer);
      if (tip.pinned || inTip(document.activeElement) || (tip.trigger && document.activeElement === tip.trigger)) return;
      tip.hideTimer = setTimeout(function () { hideTip(false); }, 180);
    });
    document.addEventListener('focusin', function (e) {
      if (tip.suppressFocus) return;
      var t = triggerOf(e.target);
      if (t) { showTip(t, false); return; }
      if (!inTip(e.target)) hideTip(false);
    });
    // iOS Safari does not always dispatch click for taps on non-interactive areas: close on pointerdown too
    document.addEventListener('pointerdown', function (e) {
      if (tip.el && !tip.el.hidden && !inTip(e.target) && !triggerOf(e.target)) hideTip(false);
    });
    document.addEventListener('click', function (e) {
      var t = triggerOf(e.target);
      if (t) {
        // tap / click pins the card (touch has no hover); a second click on a pinned card closes it
        if (tip.trigger === t && !tip.el.hidden && tip.pinned) hideTip(false); else showTip(t, true);
        return;
      }
      if (tip.el && !tip.el.hidden && !inTip(e.target)) hideTip(false);
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Tab' && tip.el && !tip.el.hidden && tip.trigger) {
        var f = tipFocusables(), a = document.activeElement;
        if (!e.shiftKey && a === tip.trigger && f.length) { f[0].focus(); e.preventDefault(); return; }
        if (inTip(a) && f.length) {
          if (e.shiftKey && a === f[0]) { tip.suppressFocus = true; tip.trigger.focus(); tip.suppressFocus = false; e.preventDefault(); return; }
          if (!e.shiftKey && a === f[f.length - 1]) { // leave the card: continue from the trigger's position in the page
            var t = tip.trigger;
            tip.suppressFocus = true; t.focus(); tip.suppressFocus = false;
            hideTip(false);
            return;
          }
        }
      }
      if (e.key !== 'Escape' || !tip.el || tip.el.hidden) return;
      hideTip(inTip(document.activeElement));
      e.preventDefault();
    });
    window.addEventListener('scroll', placeTipSoon, { capture: true, passive: true });
    window.addEventListener('resize', placeTipSoon);
  }

  // ------------------------------------------------------------------ charts

  function destroyCharts() { state.charts.forEach(function (c) { c.destroy(); }); state.charts = []; }

  function palette() {
    return {
      text2: cssVar('--text-2', '#4f4f57'), muted: cssVar('--muted', '#6b6b73'), grid: cssVar('--grid', '#e5e5e5'), line: cssVar('--line', '#ddd'),
      newer: cssVar('--series-new', '#0f7b6c'), older: cssVar('--series-old', '#b3b3ba'), surface: cssVar('--bg', '#fff')
    };
  }

  function chartTheme() {
    if (!window.Chart) return;
    var c = palette();
    Chart.defaults.color = c.muted;
    Chart.defaults.borderColor = c.grid;
    Chart.defaults.font.family = getComputedStyle(document.body).fontFamily;
    Chart.defaults.font.size = window.innerWidth < 640 ? 11 : 12;
    Chart.defaults.animation = false;
    Chart.defaults.plugins.tooltip.backgroundColor = cssVar('--tooltip-bg', '#1c1c1f');
    Chart.defaults.plugins.tooltip.titleColor = cssVar('--tooltip-fg', '#fff');
    Chart.defaults.plugins.tooltip.bodyColor = cssVar('--tooltip-fg', '#fff');
    Chart.defaults.plugins.tooltip.titleFont = { weight: '500' };
    Chart.defaults.plugins.tooltip.padding = 8;
    Chart.defaults.plugins.tooltip.cornerRadius = 8;
    Chart.defaults.plugins.tooltip.boxPadding = 4;
  }

  function chartBox(id, height, label, cls) {
    return '<div class="chart-box' + (cls ? ' ' + esc(cls) : '') + '" style="height:' + num(Math.round(height)) + 'px"><canvas id="' + esc(id) + '" role="img" aria-label="' + esc(label) + '">' + esc(label) + '. The same numbers are listed in the table below.</canvas></div>';
  }

  function truncateTo(ctx, s, maxWidth) {
    s = String(s);
    if (ctx.measureText(s).width <= maxWidth) return s;
    while (s.length > 1 && ctx.measureText(s + '\u2026').width > maxWidth) s = s.slice(0, -1);
    return s.replace(/[\s\u00B7]+$/, '') + '\u2026';
  }

  /**
   * Horizontal grouped bars. data = { labels (string | string[] per row), titles (tooltip title lines per row),
   * datasets: [{ label, color, data, errors, missing }] }. A dataset flagged missing has no values and is drawn
   * as an outlined legend entry only, so an absent platform reads as a gap rather than a broken chart.
   */
  function barChart(id, data, metric, scale) {
    var el = document.getElementById(id);
    if (!el || !window.Chart) return null;
    var c = palette();
    var log = scale === 'log';
    var narrow = el.parentNode.clientWidth < 480;
    var share = narrow ? 0.44 : 0.34;
    var chart = new Chart(el, {
      type: 'bar',
      data: {
        labels: data.labels,
        datasets: data.datasets.map(function (d) {
          return {
            label: d.label, data: d.data.map(function (v) { return log && v === 0 ? null : v; }), errors: d.errors,
            backgroundColor: d.missing ? 'transparent' : d.color, borderColor: d.color, borderWidth: d.missing ? 1 : 0, borderDash: d.missing ? [3, 3] : [],
            maxBarThickness: 18, barPercentage: 0.82, categoryPercentage: 0.78, borderRadius: 2
          };
        })
      },
      options: {
        indexAxis: 'y', responsive: true, maintainAspectRatio: false,
        scales: {
          x: {
            type: log ? 'logarithmic' : 'linear', beginAtZero: !log, border: { display: false }, grid: { color: c.grid },
            title: { display: true, text: (metric === 'alloc' ? 'Allocated per operation' : 'Mean time per operation') + (log ? ', log scale' : '') + ' \u00B7 lower is better', color: c.muted },
            ticks: {
              callback: function (v) { return M.fmtMetric(Number(v), metric); },
              maxTicksLimit: narrow ? 4 : 8, autoSkipPadding: 12, maxRotation: 0
            }
          },
          y: {
            grid: { display: false }, border: { color: c.line },
            afterFit: function (s) { var max = Math.round(s.chart.width * share); if (s.width > max) s.width = max; },
            ticks: {
              autoSkip: false, color: c.text2,
              callback: function (v) {
                var l = this.getLabelForValue(v);
                var ctx = this.ctx, ticks = this.options.ticks;
                var maxWidth = Math.round(this.chart.width * share) - ticks.padding - 8;
                ctx.save();
                ctx.font = Chart.helpers.toFont(ticks.font).string;
                var out = (Array.isArray(l) ? l : [l]).map(function (s) { return truncateTo(ctx, s, maxWidth); });
                ctx.restore();
                return out;
              }
            }
          }
        },
        plugins: {
          legend: { display: data.datasets.length > 1, position: 'top', align: 'start', labels: { boxWidth: 12, boxHeight: 12, color: c.text2, padding: 16 } },
          tooltip: {
            filter: function (item) { return item.raw !== null && item.raw !== undefined; },
            callbacks: {
              title: function (items) { var i = items[0].dataIndex; return data.titles ? data.titles[i] : data.labels[i]; },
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
    var lines = Array.isArray(data.labels[0]) ? data.labels[0].length : 1;
    return Math.max(160, Math.min(1800, bars * 16 + data.labels.length * (lines > 1 ? 20 : 12) + 96));
  }

  /** Line chart of trendData(); compact = small multiple (no axis title, few ticks). */
  function trendChart(id, data, metric, compact) {
    var el = document.getElementById(id);
    if (!el || !window.Chart) return null;
    var c = palette();
    var n = data.labels.length;
    var yRange = {};
    if (compact) { // zoom to the data (with ~10% padding): a -20% step must not look flat next to a zero baseline
      var vals = [].concat.apply([], data.datasets.map(function (d) { return d.data; })).filter(M.isNum);
      if (vals.length) {
        var lo = Math.min.apply(null, vals), hi = Math.max.apply(null, vals), pad = (hi - lo) * 0.1 || Math.abs(hi) * 0.1 || 1;
        yRange = { min: Math.max(0, lo - pad), max: hi + pad };
      }
    }
    var chart = new Chart(el, {
      type: 'line',
      data: {
        labels: data.ticks,
        datasets: data.datasets.map(function (d) {
          var older = d.tfm === 'net10.0';
          return {
            label: d.label, data: d.data, errors: d.errors, order: older ? 2 : 1,
            borderColor: older ? alpha(d.color, 0.8) : d.color, backgroundColor: d.color, pointBackgroundColor: older ? c.surface : d.color, pointBorderColor: d.color,
            borderWidth: older ? 1.25 : 2, borderDash: older ? [4, 3] : [], pointBorderWidth: older ? 1.25 : 0,
            pointRadius: n <= 12 ? (older ? 2 : 2.5) : 0, pointHoverRadius: 4, spanGaps: true, tension: 0
          };
        })
      },
      options: {
        responsive: true, maintainAspectRatio: false, interaction: { mode: 'index', intersect: false },
        layout: { padding: { top: 4, right: 8 } },
        scales: {
          y: {
            beginAtZero: false, grace: '10%', min: yRange.min, max: yRange.max, border: { display: false }, grid: { color: c.grid },
            ticks: { maxTicksLimit: compact ? 3 : 6, callback: function (v) { return M.fmtMetric(Number(v), metric); } }
          },
          x: { grid: { display: false }, border: { color: c.line }, ticks: { maxTicksLimit: compact ? 4 : 10, maxRotation: 0, autoSkipPadding: 12 } }
        },
        plugins: {
          legend: { display: false },
          tooltip: {
            filter: function (item) { return item.raw !== null && item.raw !== undefined; },
            callbacks: {
              title: function (items) { return data.titles[items[0].dataIndex]; },
              label: function (ctx) {
                var err = ctx.dataset.errors[ctx.dataIndex];
                return ctx.dataset.label + ': ' + M.fmtMetric(ctx.raw, metric) + (metric !== 'alloc' && M.isNum(err) && err > 0 ? ' \u00B1 ' + M.fmtTime(err) : '');
              }
            }
          }
        }
      }
    });
    state.charts.push(chart);
    return chart;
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

  /** Short label of a case for a chart axis, and its tooltip title lines (readable label + identifier). */
  function caseAxis(pr) { return M.shortLabel(pr, state.catalog); }
  /** Parameters shared by every case of a class ('' when they differ): shown once in the heading, not on every bar. */
  function commonParams(cases) {
    var p = cases.length ? cases[0].params : '';
    return p && cases.every(function (c) { return c.params === p; }) ? p : '';
  }
  function axisLabels(cases) {
    var common = commonParams(cases);
    return cases.map(function (pr) { return common ? M.benchLabel(pr, state.catalog).title : caseAxis(pr); });
  }
  function classHeading(t, cases) {
    var common = commonParams(cases);
    var info = M.classInfo(state.catalog, cases.length ? cases[0].suite : '', t);
    return esc(info.title) + (common ? ' <small>' + esc(M.paramsLabel(common, info.params)) + '</small>' : '');
  }
  function caseTitle(pr, extra) {
    var l = M.benchLabel(pr, state.catalog);
    return [l.params ? l.title + ' \u00B7 ' + l.params : l.title, l.id].concat(extra ? [extra] : []);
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
      // sub-nanosecond pairs are at the timer's resolution: their huge percentages are noise, not headlines
      var tiny = function (r) { return M.isNum(r.mean) && M.isNum(r.prevMean) && r.mean < 1 && r.prevMean < 1; };
      var changed = rows.filter(function (r) { return (r.v === 'R' || r.v === 'I') && !tiny(r); })
        .map(function (r) { return { r: r, pct: M.deltaPct(r.mean, r.prevMean) }; });
      var slower = changed.filter(function (x) { return x.r.v === 'R'; }).sort(function (a, b) { return b.pct - a.pct; }).slice(0, 5);
      var faster = changed.filter(function (x) { return x.r.v === 'I'; }).sort(function (a, b) { return a.pct - b.pct; }).slice(0, 5);
      var legs = M.isNum(c.legs) ? c.legs : 0;
      var okLegs = Math.max(0, legs - (c.failedLegs || 0) - (c.partialLegs || 0));
      var newer = idx.runs.slice(0, idx.runs.indexOf(entry)).filter(function (r) { return r.smoke || r.superseded; });

      var html = '<h1>Benchmark results</h1>' +
        '<p class="lead">Small .NET experiments, each run with <a href="https://benchmarkdotnet.org/">BenchmarkDotNet</a> on .NET 10 and .NET 11 on Ubuntu, Windows and macOS. Lower is better everywhere.</p>';
      if (newer.length) html += '<p class="hint">' + num(newer.length) + ' newer smoke-test or superseded ' + plural(newer.length, 'run is', 'runs are') + ' not used as the headline; see <a href="' + href('changes', { run: newer[0].id }) + '">Changes</a>.</p>';

      var speed = [['R', c.regressions], ['I', c.improvements], ['U', c.unchanged], ['N', c['new']]];
      if (c.unavailable) speed.push(['X', c.unavailable]);

      function legCount(n, cls) {
        return '<b class="' + (n ? esc(cls) : 'zero') + '">' + num(n) + '</b>';
      }

      html += '<section aria-labelledby="h-latest"><h2 id="h-latest">Latest run</h2><div class="run-panel">' +
        '<div class="run-id"><p class="run-date">' + esc(M.fmtDate(entry.timestamp)) + '</p>' +
        '<p class="meta">commit ' + (entry.sha7 ? link(entry.commitUrl, '<code>' + esc(entry.sha7) + '</code>') : 'n/a') +
        ' \u00B7 job ' + esc(entry.job || 'n/a') + runTags(entry) + '</p>' +
        '<p class="meta">' + num(entry.suites.length) + ' ' + plural(entry.suites.length, 'suite', 'suites') + ' \u00B7 ' +
        num(c.cases) + ' ' + plural(c.cases, 'measurement', 'measurements') + (entry.runUrl ? ' \u00B7 ' + link(entry.runUrl, 'CI log') : '') + '</p>' +
        '<p class="meta">Legs: ' + legCount(okLegs, '') + ' complete \u00B7 ' + legCount(c.partialLegs, 'warn') +
        ' partial \u00B7 ' + legCount(c.failedLegs, 'bad') + ' failed' +
        (c.missingLegs ? ' \u00B7 ' + legCount(c.missingLegs, 'bad') + ' missing' : '') +
        (M.isNum(c.plannedLegs) ? ' of ' + legCount(c.plannedLegs, '') + ' planned' : '') + '</p>' +
        '<p class="hint">A leg is one suite on one OS with one .NET version.</p></div>' +
        '<div class="run-speed"><h3 class="sr-only">Compared with the previous run</h3><p class="label" aria-hidden="true">Compared with the previous run</p><ul class="figures" role="list">' +
        speed.map(function (item) {
          var v = M.VERDICT[item[0]];
          return '<li><a href="' + href('changes', { run: entry.id, v: item[0] }) + '" title="' + esc(v.long || v.label) + '">' +
            '<span class="fig' + (item[1] && item[0] !== 'U' ? '' : ' zero') + '">' + num(item[1]) + '</span>' +
            '<span class="fig-label"><span class="key ' + esc(v.cls) + '" aria-hidden="true"></span>' + esc(v.label) + '</span></a></li>';
        }).join('') + '</ul>' +
        '<p class="meta">Memory: <a href="' + href('changes', { run: entry.id, v: 'R', metric: 'alloc' }) + '"><b>' + num(c.allocRegressions) + '</b> more<span class="sr-only"> memory allocated</span></a>' +
        ' \u00B7 <a href="' + href('changes', { run: entry.id, v: 'I', metric: 'alloc' }) + '"><b>' + num(c.allocImprovements) + '</b> less<span class="sr-only"> memory allocated</span></a></p></div>' +
        '</div></section>';

      // Heat map
      html += '<section aria-labelledby="h-heat"><h2 id="h-heat">Changes by machine</h2>' +
        '<p class="about">How many benchmarks got slower or faster than in the previous run, per machine. Select a cell for the list.</p>' +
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
              '<span class="heat-counts"><span class="bad-text">' + num(cell.R) + ' slower</span> \u00B7 <span class="good-text">' + num(cell.I) + ' faster</span></span>' +
              (cell.N ? '<span class="heat-counts">' + num(cell.N) + ' new</span>' : '') +
              (cell.X ? '<span class="heat-counts">' + num(cell.X) + ' unavailable</span>' : '') +
              (cell.failed || cell.partial ? '<span class="fail-note">' + (cell.failed ? num(cell.failed) + ' failed' : '') + (cell.failed && cell.partial ? ', ' : '') + (cell.partial ? num(cell.partial) + ' partial' : '') + ' ' + plural((cell.failed || 0) + (cell.partial || 0), 'leg', 'legs') + '</span>' : '') +
              '</a></td>';
          }).join('') + '</tr>';
        }).join('') + '</tbody></table></div></section>';

      function changeTable(list, title, id) {
        if (!list.length) return '<div><h3 id="' + id + '">' + esc(title) + '</h3><p class="hint">Nothing beyond the noise band.</p></div>';
        return '<div><h3 id="' + id + '">' + esc(title) + '</h3><div class="table-wrap"><table class="compact" aria-labelledby="' + id + '"><thead><tr><th scope="col">Benchmark</th><th scope="col" class="num">Previous / now</th><th scope="col" class="num">Change</th></tr></thead><tbody>' +
          list.map(function (x) {
            var r = x.r;
            return '<tr><td class="wrap-any">' + benchHtml(r, { suite: true, meta: M.osLabel(r.os) + ' \u00B7 ' + M.tfmLabel(r.tfm) }) + '</td>' +
              '<td class="num"><span class="prev">' + esc(M.fmtTime(r.prevMean)) + '</span><span class="now">' + esc(M.fmtTime(r.mean)) + '</span></td><td class="num">' + badge(r.v, null, M.fmtPct(x.pct)) + '</td></tr>';
          }).join('') + '</tbody></table></div></div>';
      }
      html += '<section aria-labelledby="h-top"><h2 id="h-top">Biggest changes since the previous run</h2><div class="two-col">' +
        changeTable(slower, 'Slowed down the most', 'h-top-slow') + changeTable(faster, 'Sped up the most', 'h-top-fast') + '</div>' +
        '<p class="hint">Benchmarks that took under 1 ns in both runs are left out here: at that scale the timer\u2019s resolution, not the code, decides the change.</p>' +
        '<p class="more"><a href="' + href('changes', { run: entry.id }) + '">All changes \u2192</a></p></section>';

      // Suites
      var snap = state.latest.groups;
      var lastOf = function (s) { return snap.filter(function (g) { return g.suite === s; }).map(function (g) { return g.timestamp || ''; }).sort().pop() || ''; };
      // the column only earns its place when suites were last measured at different times
      var showLast = M.uniq(idx.suites.map(lastOf)).length > 1;
      html += '<section aria-labelledby="h-suites"><h2 id="h-suites">Suites</h2><div class="table-wrap"><table><thead><tr><th scope="col">Suite</th><th scope="col" class="num">Benchmarks</th><th scope="col" class="num">Machines</th>' + (showLast ? '<th scope="col">Last measured</th>' : '') + '<th scope="col"><span class="sr-only">Links</span></th></tr></thead><tbody>' +
        idx.suites.map(function (s) {
          var gs = snap.filter(function (g) { return g.suite === s; });
          var keys = M.uniq(M.flatten(gs).map(M.caseKey));
          var last = lastOf(s);
          return '<tr><th scope="row"><a href="' + href('suite', { s: s }) + '">' + esc(M.suiteTitle(state.catalog, s)) + '</a></th><td class="num">' + num(keys.length) + '</td><td class="num">' + num(gs.length) + ' of 6</td>' + (showLast ? '<td class="when">' + esc(last ? M.fmtDate(last) : 'never') + '</td>' : '') +
            '<td class="links"><a href="' + href('suite', { s: s }) + '">Compare</a> <a href="' + href('trends', { s: s }) + '">Trends</a></td></tr>';
        }).join('') + '</tbody></table></div></section>';

      html += readingGuide(true);
      return html;
    });
  }

  function readingGuide(collapsed) {
    var body = '<ul>' +
      '<li><strong>Mean</strong> is the average time of one call. Units: ns (a billionth of a second), \u00B5s (1,000 ns), ms (1,000 \u00B5s).</li>' +
      '<li><strong>Error</strong> (\u00B1) is half of the 99.9% confidence interval. Hover a value on the Compare page to see it. <strong>StdDev</strong> is how much single measurements varied.</li>' +
      '<li><strong>Allocated</strong> is the managed memory created per call (1 KB = 1,024 bytes). <strong>Gen0</strong> counts garbage collections per 1,000 calls.</li>' +
      '<li><strong>Lower is better</strong> for every number on this site.</li>' +
      '<li><strong>Slower</strong> and <strong>faster</strong> compare a result with the most recent earlier run on the same OS, .NET version and BenchmarkDotNet job. ' +
      'A change counts only when it is larger than the noise band: 5%, or twice the relative error of either run if that is larger. ' +
      '<strong>Unavailable</strong> means the run produced no number for that benchmark, for example because it threw or timed out.</li>' +
      '<li><strong>Names.</strong> Each benchmark is named after what it tests, such as <em>List&lt;T&gt; \u00B7 Any(), has items</em>. Hover, focus or tap a name to see a one-line description, the code and the exact <code>Class.Method</code> name.</li>' +
      '<li><strong>Under 1 ns</strong> is a few CPU cycles, close to the limit of what BenchmarkDotNet can measure. Large percentages at that scale are noise.</li>' +
      '<li><strong>CI machines are noisy.</strong> GitHub-hosted runners are shared virtual machines, and the hardware behind a label can change between runs. ' +
      'Treat a single flagged change as a hint, check the <a href="#/trends">trend</a>, and re-run locally before deciding anything. Runs of the <code>dry</code> job run each benchmark once. They are smoke tests: listed under Changes, never used as results or as a baseline.</li>' +
      '<li><strong>Machines, not only operating systems.</strong> macOS runners are Apple Silicon (arm64); Ubuntu and Windows runners are x64. Runtime and OS summaries only compare results from the same commit and job.</li>' +
      '</ul>';
    return collapsed
      ? '<details class="guide"><summary>How to read these numbers</summary>' + body + '</details>'
      : '<section aria-labelledby="h-guide"><h2 id="h-guide">How to read these numbers</h2>' + body + '</section>';
  }

  // ------------------------------------------------------------------ suite view

  /** Full statistics of one leg; every time column shares one unit, the allocation column another. */
  function resultTable(rows, caption) {
    var tu = M.columnUnit(rows.map(function (r) { return r.mean; }), 'mean');
    var au = M.columnUnit(rows.map(function (r) { return r.alloc; }), 'alloc');
    return '<div class="table-wrap"><table><caption>' + esc(caption) + '</caption><thead><tr>' +
      '<th scope="col">Benchmark</th><th scope="col" class="num">Mean \u00B1 error <small>' + esc(tu.unit) + '</small></th><th scope="col" class="num">StdDev <small>' + esc(tu.unit) + '</small></th>' +
      '<th scope="col" class="num">Allocated <small>' + esc(au.unit) + '</small></th><th scope="col" class="num">Gen0 <small>/ 1k ops</small></th><th scope="col" class="num">Previous <small>' + esc(tu.unit) + '</small></th><th scope="col" class="num">\u0394 time</th><th scope="col">vs previous</th></tr></thead><tbody>' +
      rows.map(function (r) {
        var pct = M.deltaPct(r.mean, r.prevMean);
        return '<tr><th scope="row">' + benchHtml(r) + '</th><td class="num">' + esc(tu.fmt(r.mean)) + errHtml(M.isNum(r.error) && r.error > 0 ? tu.fmt(r.error) : '') + '</td>' +
          '<td class="num">' + esc(M.isNum(r.stddev) ? tu.fmt(r.stddev) : 'n/a') + '</td>' +
          '<td class="num">' + esc(au.fmt(r.alloc)) + '</td><td class="num">' + esc(M.isNum(r.gen0) ? r.gen0 : 'n/a') + '</td>' +
          '<td class="num">' + esc(tu.fmt(r.prevMean)) + '</td><td class="num">' + esc(pct === null ? '\u2014' : M.fmtPct(pct)) + '</td>' +
          '<td>' + badge(r.v) + (r.va === 'R' || r.va === 'I' ? ' ' + badge(r.va, M.ALLOC_VERDICT) : '') + '</td></tr>';
      }).join('') + '</tbody></table></div>';
  }

  /** The six machines of a full run, in column order: every OS with .NET 10 and .NET 11. */
  function legColumns(groups, suite) {
    var oses = M.OS_ORDER.slice(), tfms = M.TFM_ORDER.slice();
    (groups || []).forEach(function (g) {
      if (g.suite !== suite) return;
      if (oses.indexOf(g.os) < 0) oses.push(g.os);
      if (tfms.indexOf(g.tfm) < 0) tfms.push(g.tfm);
    });
    var cols = [];
    oses.forEach(function (o) { tfms.forEach(function (t) { cols.push({ os: o, tfm: t, key: o + '|' + t }); }); });
    return { oses: oses, tfms: tfms, cols: cols };
  }

  /** Round axis steps: 1, 2, 2.5 or 5 times a power of ten, about four steps up to max. */
  function niceTicks(max) {
    if (!(max > 0)) return [0, 1];
    var raw = max / 4, p = Math.pow(10, Math.floor(Math.log10(raw))), n = raw / p;
    var step = (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p;
    var ticks = [];
    for (var t = 0; t < max + step * 0.999; t += step) ticks.push(+t.toPrecision(12));
    return ticks;
  }

  /**
   * The comparison chart above each table (after OpenBenchmarking.org's horizontal result bars, with a dumbbell-style
   * tick for the second runtime): one panel per OS on one shared scale, so bar lengths compare across variants and
   * across operating systems. Bar = the newest .NET version, tick = the older one, value at the bar end. Rows are
   * sorted fastest first by the geometric mean over every machine; the fastest bar in each panel gets the accent.
   * Built from HTML so it follows the theme, prints and scales; the table below holds the same numbers.
   */
  function compareChart(set, cols, metric, opts) {
    if (set.archived) {
      return '<p class="hint">These runs constructed the query without enumerating the sorted output. See <a href="' +
        href('trends', { s: set.rows[0].suite, metric: metric }) + '">Trends</a> for the full archive.</p>';
    }
    opts = opts || {};
    var oses = cols.oses, tfms = cols.tfms;
    var barTfm = tfms[tfms.length - 1], tickTfm = tfms.length > 1 ? tfms[0] : null;
    var val = function (c, os, tfm) { var r = tfm && c.cells[os + '|' + tfm]; var v = r ? M.metricValue(r, metric) : null; return M.isNum(v) ? v : null; };
    var vals = [];
    set.rows.forEach(function (c) { oses.forEach(function (o) { tfms.forEach(function (t) { var v = val(c, o, t); if (v !== null) vals.push(v); }); }); });
    if (!vals.length) return '';
    var unit = M.columnUnit(vals, metric);
    if (opts.fmt) unit = { fmt: opts.fmt, unit: '' };
    var ticks = niceTicks(Math.max.apply(null, vals));
    var top = ticks[ticks.length - 1] || 1;
    var pos = function (v) { return Math.max(0, Math.min(100, v / top * 100)); };
    var rows = set.rows.map(function (c) {
      var bars = oses.map(function (o) { return val(c, o, barTfm); }).filter(function (v) { return v !== null && v > 0; });
      return { c: c, gm: bars.length ? M.geomean(bars) : Infinity };
    });
    if (!opts.keepOrder) rows.sort(function (a, b) { return a.gm - b.gm; });
    var best = {};
    oses.forEach(function (o) {
      var vs = set.rows.map(function (c) { return val(c, o, barTfm); }).filter(function (v) { return v !== null; });
      best[o] = vs.length > 1 ? Math.min.apply(null, vs) : null;
    });
    var tfmName = function (t) { return M.tfmLabel(t); };
    var head = '<div class="cc-row cc-head" aria-hidden="true"><span class="cc-label">' + esc(set.compare || 'Variant') + '</span>' +
      oses.map(function (o) { return '<span class="cc-os">' + esc(M.osLabel(o)) + '</span>'; }).join('') + '</div>';
    var body = rows.map(function (x) {
      var c = x.c;
      return '<div class="cc-row"><span class="cc-label" title="' + esc(c.label.type) + '">' + esc(c.label.type) + '</span>' +
        oses.map(function (o) {
          var vb = val(c, o, barTfm), vt = val(c, o, tickTfm);
          if (vb === null && vt === null) return '<span class="cc-cell"><span class="cc-tag">' + esc(M.osLabel(o)) + '</span><span class="cc-plot"><span class="cc-none">no result</span></span></span>';
          var rowBest = opts.bestPerRow ? Math.min.apply(null, oses.map(function (q) { var v = val(c, q, barTfm); return v === null ? Infinity : v; })) : null;
          var isBest = opts.bestPerRow ? vb !== null && vb === rowBest : vb !== null && best[o] !== null && vb === best[o];
          var tip = M.osLabel(o) + ': ' + (vb !== null ? tfmName(barTfm) + ' ' + unit.fmt(vb) + ' ' + unit.unit : '') +
            (vt !== null ? (vb !== null ? ', ' : '') + tfmName(tickTfm) + ' ' + unit.fmt(vt) + ' ' + unit.unit : '') +
            (opts.bestPerRow ? (isBest ? ' \u00B7 best machine for this suite' : '') : vb !== null && best[o] && vb > best[o] ? ' \u00B7 ' + (vb / best[o]).toFixed(vb / best[o] >= 10 ? 0 : 1) + '\u00D7 the fastest here' : isBest ? ' \u00B7 fastest here' : '');
          return '<span class="cc-cell' + (isBest ? ' best' : '') + '" title="' + esc(tip) + '"><span class="cc-tag">' + esc(M.osLabel(o)) + '</span><span class="cc-plot">' +
            (vb !== null ? '<span class="cc-bar" style="width:' + pos(vb).toFixed(2) + '%"></span>' : '') +
            (vt !== null ? '<span class="cc-tick" style="left:' + pos(vt).toFixed(2) + '%"></span>' : '') +
            '<span class="cc-val" style="left:' + pos(Math.max(vb || 0, vt || 0)).toFixed(2) + '%">' + esc(vb !== null ? unit.fmt(vb) : unit.fmt(vt)) + '</span>' +
            '</span></span>';
        }).join('') + '</div>';
    }).join('');
    var axis = '<div class="cc-row cc-axis" aria-hidden="true"><span class="cc-label">' + esc(opts.unitText || unit.unit + ' ' + (metric === 'alloc' ? 'allocated' : 'per operation')) + '</span>' +
      oses.map(function () {
        return '<span class="cc-cell"><span class="cc-plot">' + ticks.map(function (t) { return '<span class="cc-tk" style="left:' + pos(t).toFixed(2) + '%">' + esc(unit.fmt(t)) + '</span>'; }).join('') + '</span></span>';
      }).join('') + '</div>';
    var label = opts.label || (metric === 'alloc' ? 'Memory' : 'Time') + ' per operation for each ' + (set.compare || 'variant').toLowerCase() + ' on ' + oses.map(M.osLabel).join(', ') +
      '; bars ' + tfmName(barTfm) + (tickTfm ? ', ticks ' + tfmName(tickTfm) : '') + '. The table below lists the same numbers.';
    return '<figure class="cc" role="img" aria-label="' + esc(label) + '" style="--cc-grid:' + (100 / Math.max(1, ticks.length - 1)).toFixed(4) + '%;--cc-panels:' + oses.length + '">' + head + body + axis + '</figure>';
  }

  /** Legend shared by every comparison chart on the page. */
  function compareLegend(cols, metric) {
    var tfms = cols.tfms;
    return '<p class="cc-legend"><span class="lg"><span class="cc-key bar" aria-hidden="true"></span>' + esc(M.tfmLabel(tfms[tfms.length - 1])) + '</span>' +
      (tfms.length > 1 ? '<span class="lg"><span class="cc-key tick" aria-hidden="true"></span>' + esc(M.tfmLabel(tfms[0])) + '</span>' : '') +
      '<span class="lg"><span class="cc-key best" aria-hidden="true"></span>' + (metric === 'alloc' ? 'Least memory' : 'Fastest') + ' on that OS</span>' +
      '<span class="lg">Shorter is better \u00B7 one scale per chart</span></p>';
  }

  /** "-12%" of .NET 11 against .NET 10 on the same OS, coloured only when it is outside the noise band. */
  function runtimeDelta(a, b, metric) {
    if (!a || !b) return '';
    var va = M.metricValue(a, metric), vb = M.metricValue(b, metric);
    if (!M.isNum(va) || !M.isNum(vb) || va === vb) return ''; // identical (typical for allocations): nothing to say
    var v = M.classify(a, b, metric);
    var cls = v === 'I' ? 'good' : v === 'R' ? 'bad' : 'neutral';
    var text = M.fmtChangePct(vb, va, metric);
    var word = v === 'I' ? (metric === 'alloc' ? 'less memory' : 'faster') : v === 'R' ? (metric === 'alloc' ? 'more memory' : 'slower') : 'within noise';
    return '<span class="vs ' + cls + '" title="' + esc('.NET 11 vs .NET 10 on this OS: ' + word) + '">' + esc(text) + '<span class="sr-only"> vs .NET 10, ' + esc(word) + '</span></span>';
  }

  /**
   * One comparison table: rows = the variants that do the same job (e.g. T[], List<T>, ICollection<T>),
   * columns = every OS x .NET version. Each cell has the value and a bar on one scale shared by the whole
   * table, so a glance down a column compares the variants and a glance along a row compares the machines.
   * The fastest variant of each column is marked. Matched .NET 11 values show their change against .NET 10.
   */
  function compareTable(set, cols, metric, captionText, runtimePairs) {
    var vals = [];
    set.rows.forEach(function (c) { cols.cols.forEach(function (k) { var r = c.cells[k.key]; if (r && M.isNum(M.metricValue(r, metric))) vals.push(M.metricValue(r, metric)); }); });
    var unit = M.columnUnit(vals, metric);
    var max = vals.length ? Math.max.apply(null, vals) : 0;
    var best = {};
    cols.cols.forEach(function (k) {
      var w = set.archived ? null : M.pickWinner(set.rows.map(function (c) { return c.cells[k.key] ? M.metricValue(c.cells[k.key], metric) : null; }), set.rows.map(function (c) { return c.key; }));
      best[k.key] = w ? w.winners : [];
    });
    var present = cols.cols.filter(function (k) { return set.rows.some(function (c) { return c.cells[k.key]; }); });
    var oses = cols.oses.filter(function (o) { return present.some(function (k) { return k.os === o; }); });
    var tfms = cols.tfms;
    var shown = [];
    oses.forEach(function (o) { tfms.forEach(function (t) { shown.push({ os: o, tfm: t, key: o + '|' + t }); }); });
    return '<div class="table-wrap"><table class="matrix"><caption class="sr-only">' + esc(captionText) + '</caption><thead>' +
      '<tr><th scope="col" rowspan="2" class="mx-corner">' + esc(set.compare) + '<small>' + esc(unit.unit) + (metric === 'alloc' ? ' allocated' : '') + ' per operation</small></th>' +
      oses.map(function (o) { return '<th scope="colgroup" colspan="' + tfms.length + '" class="mx-os">' + esc(M.osLabel(o)) + '</th>'; }).join('') + '</tr>' +
      '<tr>' + shown.map(function (k, i) { return '<th scope="col" class="num mx-tfm' + (i % tfms.length === 0 ? ' mx-first' : '') + '">' + esc(M.tfmLabel(k.tfm)) + '</th>'; }).join('') + '</tr></thead><tbody>' +
      set.rows.map(function (c) {
        return '<tr><th scope="row">' + benchButton(c, c.label.type) + '</th>' + shown.map(function (k, i) {
          var r = c.cells[k.key], first = i % tfms.length === 0 ? ' mx-first' : '';
          if (!r || !M.isNum(M.metricValue(r, metric))) return '<td class="num mx-cell gap' + first + '">–<span class="sr-only"> no result</span></td>';
          var v = M.metricValue(r, metric);
          var isBest = best[k.key].indexOf(c.key) >= 0 && best[k.key].length < set.rows.length;
          var w = max > 0 ? Math.max(v > 0 ? 1.5 : 0, v / max * 100) : 0;
          var delta = k.tfm === 'net11.0' && runtimePairs[k.os] ? runtimeDelta(c.cells[k.os + '|net10.0'], r, metric) : '';
          return '<td class="num mx-cell' + first + (isBest ? ' best' : '') + '"' + (metric !== 'alloc' && M.isNum(r.error) && r.error > 0 ? ' title="± ' + esc(unit.fmt(r.error) + ' ' + unit.unit) + ' (99.9% confidence)"' : '') + '>' +
            '<span class="mx-val"><span>' + esc(unit.fmt(v)) + (isBest ? '<span class="sr-only"> (' + (metric === 'alloc' ? 'least in this column' : 'fastest in this column') + ')</span>' : '') + '</span>' + delta + '</span>' +
            '<span class="mx-bar" aria-hidden="true"><span style="width:' + w.toFixed(1) + '%"></span></span></td>';
        }).join('') + '</tr>';
      }).join('') + '</tbody></table></div>' +
      (metric !== 'alloc' && vals.length && max < 1 ? '<p class="hint small-note">Every value here is under 1 ns, about the length of a few CPU cycles and close to what BenchmarkDotNet can resolve. Treat the differences, including the large percentages, as noise.</p>' : '');
  }

  /**
   * Compare (route "suite"): for one suite, every benchmark class as a set of tables. A table holds the
   * variants that do the same job (curated in scripts/benchmark-names.json) against all six machines
   * (Ubuntu, Windows, macOS x .NET 10, .NET 11), so types, operating systems and runtimes are compared at once.
   */
  function viewSuite(p) {
    var groups = state.latest.groups;
    var suites = state.index.suites;
    if (!suites.length) return Promise.resolve('<h1>Compare</h1>' + emptyState('No suites have been recorded yet.'));
    var s = pick(p.get('s'), suites, defaultSuite(suites));
    var metric = pick(p.get('metric'), ['mean', 'alloc'], 'mean');
    var gs = groups.filter(function (g) { return g.suite === s; }).sort(function (a, b) { return M.sortOs(a.os, b.os) || M.sortTfm(a.tfm, b.tfm); });
    var html = '<h1>' + esc(M.suiteTitle(state.catalog, s)) + '</h1>' +
      '<form class="controls" aria-label="Comparison options" onsubmit="return false">' +
      sel('s', 'Suite', suites.map(function (x) { return { value: x, label: M.suiteTitle(state.catalog, x) }; }), s) +
      sel('metric', 'Measure', [{ value: 'mean', label: 'Time per operation' }, { value: 'alloc', label: 'Memory per operation' }], metric) + '</form>';
    if (!gs.some(function (g) { return g.rows.length; })) {
      return Promise.resolve(html + emptyState('No results for this suite yet. Every run of it failed or was a smoke test; the Changes page lists both.'));
    }
    var cols = legColumns(gs, s);
    var matrix = M.compareMatrix(gs, s, state.catalog);
    var runtimePairs = {};
    cols.oses.forEach(function (os) {
      var common = M.comparableGroups(gs, s, 'tfm', os);
      runtimePairs[os] = common.ref && common.ref.sha && common.ref.job &&
        common.fresh.some(function (g) { return g.tfm === 'net10.0'; }) &&
        common.fresh.some(function (g) { return g.tfm === 'net11.0'; });
    });
    html += '<p class="lead">Each chart puts every variant on every operating system on one scale, fastest first. Under each chart, the table gives exact values and the change from .NET 10 when both runtimes use the same commit and job.</p>' +
      compareLegend(cols, metric);

    var refs = M.uniq(gs.map(function (g) { return (g.sha7 || '?') + ' · ' + (g.job || '?') + ' job'; }));
    if (refs.length > 1) html += '<p class="notice">These results come from different commits or BenchmarkDotNet jobs (' + esc(refs.join('; ')) + '), so part of a difference can be a code change rather than the machine or runtime.</p>';
    var missing = cols.cols.filter(function (k) { return !gs.some(function (g) { return g.os === k.os && g.tfm === k.tfm && g.rows.length; }); });
    if (missing.length) html += '<p class="hint">No results yet for ' + esc(missing.map(function (k) { return M.osLabel(k.os) + ' with ' + M.tfmLabel(k.tfm); }).join(', ')) + '. Those cells show a dash.</p>';

    if (matrix.length > 1) {
      html += '<nav class="toc" aria-label="Benchmarks in this suite"><ul>' + matrix.map(function (cls, i) {
        return '<li><a href="#cls-' + i + '" data-jump="cls-' + i + '">' + esc(cls.info.title) + '</a></li>';
      }).join('') + '</ul></nav>';
    }

    matrix.forEach(function (cls, i) {
      var commonP = M.uniq(cls.sets.map(function (x) { return x.params; }));
      var oneParam = commonP.length === 1 ? M.paramsLabel(commonP[0], cls.info.params) : '';
      html += '<section class="bench" aria-labelledby="cls-' + i + '"><h2 id="cls-' + i + '" tabindex="-1">' + esc(cls.info.title) + (oneParam ? ' <small>' + esc(oneParam) + '</small>' : '') + '</h2>' +
        (cls.info.about ? '<p class="about">' + esc(cls.info.about) + '</p>' : '') +
        (cls.info.why ? '<p class="why"><strong>Why compare these:</strong> ' + esc(cls.info.why) + '</p>' : '');
      cls.sets.forEach(function (set) {
        var pl = commonP.length > 1 ? M.paramsLabel(set.params, cls.info.params) : '';
        var head = [set.op, pl].filter(Boolean).join(' · ');
        if (head) html += '<h3>' + esc(head) + '</h3>';
        html += compareChart(set, cols, metric) +
          '<details class="cc-table"><summary>Table: exact values and the change from .NET 10</summary>' +
          compareTable(set, cols, metric, cls.info.title + (head ? ', ' + head : '') + ': ' + (metric === 'alloc' ? 'memory' : 'time') + ' per operation on every OS and .NET version', runtimePairs) + '</details>';
      });
      html += '<details class="stats"><summary>Full BenchmarkDotNet statistics</summary>' + gs.map(function (g) {
        var rows = g.rows.filter(function (r) { return r.type === cls.type; }).map(function (r) { r.suite = s; return r; });
        return rows.length ? resultTable(rows, M.osLabel(g.os) + ', ' + M.tfmLabel(g.tfm)) : '';
      }).join('') + '</details></section>';
    });

    html += '<details class="machines"><summary>Machines</summary><ul class="hw">' + gs.map(function (g) {
      return '<li><strong>' + esc(M.osLabel(g.os) + ', ' + M.tfmLabel(g.tfm)) + '</strong> ' + esc([g.cpu, g.arch, g.runtime].filter(Boolean).join(' · ')) +
        ' <span class="hw-when">' + esc(M.fmtDate(g.timestamp)) + ' · commit </span>' + commitLink(g.sha, g.sha7) + (g.job ? ' <span class="hw-when">· ' + esc(g.job) + ' job</span>' : '') + (g.sample ? ' <span class="pill sample">sample</span>' : '') + '</li>';
    }).join('') + '</ul><p class="hint">macOS runners are Apple Silicon (arm64); Ubuntu and Windows runners are x64 virtual machines. A column compares whole machines, not only operating systems.</p></details>';
    return Promise.resolve({ html: html, after: [bindJumps] });
  }

  /** In-page links of the table of contents: move focus to the heading without changing the route hash. */
  function bindJumps() {
    main.querySelectorAll('a[data-jump]').forEach(function (a) {
      a.addEventListener('click', function (e) {
        var t = document.getElementById(a.getAttribute('data-jump'));
        if (!t) return;
        e.preventDefault();
        t.scrollIntoView();
        t.focus({ preventScroll: true });
      });
    });
  }


  // ------------------------------------------------------------------ axis comparisons (tfm / os)

  function staleNote(stale, axis) {
    if (!stale.length) return '';
    var label = axis === 'tfm' ? M.tfmLabel : M.osLabel;
    return stale.map(function (g) { return label(g[axis]) + ' (commit ' + (g.sha7 || '?') + ', ' + (g.job || '?') + ' job, ' + M.fmtDate(g.timestamp) + ')'; }).join('; ');
  }

  function ratioText(r, plain, metric, counts) {
    var t = esc(M.fmtRatio(r));
    if (plain) return t;
    if (r === 0) return '<span class="good-text">' + t + '</span>';
    var w = M.ratioWords(metric), tone = M.ratioTone(r);
    if (counts && ((tone === 'bad' && !(counts.R > counts.I)) || (tone === 'good' && !(counts.I > counts.R)))) return t + ' <small>no clear change</small>';
    if (tone === 'good') return '<span class="good-text">' + t + ' <small>' + w.better + '</small></span>';
    if (tone === 'bad') return '<span class="bad-text">' + t + ' <small>' + w.worse + '</small></span>';
    return t + ' <small>' + (counts ? 'no clear change' : w.same) + '</small>';
  }

  /** .NET 11 vs .NET 10 for one suite on one OS: verdict counts and the geometric-mean ratio (same commit and job only). */
  function runtimeSummary(groups, suite, os, metric) {
    var cg = M.comparableGroups(groups, suite, 'tfm', os);
    var c = { R: 0, I: 0, U: 0 }, pairs = [], tiny = 0;
    M.pairAcross(cg.fresh, suite, 'tfm', os).forEach(function (pr) {
      var a = pr.cells['net10.0'], b = pr.cells['net11.0'];
      if (!a || !b) return;
      if (metric !== 'alloc' && M.metricValue(a, metric) < 1 && M.metricValue(b, metric) < 1) { tiny++; return; }
      var v = M.classify(a, b, metric); if (v) c[v]++;
      pairs.push([M.metricValue(b, metric), M.metricValue(a, metric)]);
    });
    return { counts: c, n: c.R + c.I + c.U, tiny: tiny, rs: M.ratioSummary(pairs), stale: cg.stale };
  }

  /**
   * .NET 11 against .NET 10 as a diverging chart: one row per suite, one panel per OS, bars growing from 1.00x on a
   * log scale (0.5x and 2x are the same length). A bar is coloured only when the counted changes back the ratio,
   * the same rule as ratioText(); the direction (left = faster, right = slower) carries the meaning without colour.
   */
  function ratioChart(suites, oses, sums, metric) {
    var all = [];
    suites.forEach(function (s) { oses.forEach(function (o) { var x = sums[s][o]; if (x && x.rs.geomean > 0) all.push(Math.abs(Math.log2(x.rs.geomean))); }); });
    if (!all.length) return '';
    var ext = Math.min(3, Math.max(1, Math.ceil(Math.max.apply(null, all))));   // 2x, 4x or 8x each side
    var pos = function (r) { return 50 + Math.max(-1, Math.min(1, Math.log2(r) / ext)) * 50; };
    var ticks = []; for (var e = -ext; e <= ext; e++) ticks.push(Math.pow(2, e));
    var w = M.ratioWords(metric);
    var head = '<div class="cc-row cc-head" aria-hidden="true"><span class="cc-label">Suite</span>' + oses.map(function (o) { return '<span class="cc-os">' + esc(M.osLabel(o)) + '</span>'; }).join('') + '</div>';
    var body = suites.map(function (s) {
      return '<div class="cc-row"><span class="cc-label" title="' + esc(M.suiteTitle(state.catalog, s)) + '">' + esc(M.suiteTitle(state.catalog, s)) + '</span>' + oses.map(function (o) {
        var x = sums[s][o], r = x && x.n ? x.rs.geomean : null;
        if (!(r > 0)) return '<span class="cc-cell"><span class="cc-tag">' + esc(M.osLabel(o)) + '</span><span class="cc-plot"><span class="cc-none">no result</span></span></span>';
        var tone = M.ratioTone(r);
        var agrees = (tone === 'good' && x.counts.I > x.counts.R) || (tone === 'bad' && x.counts.R > x.counts.I);
        var cls = agrees ? tone : 'neutral';
        var p = pos(r), left = Math.min(50, p), width = Math.abs(p - 50);
        var word = agrees ? (tone === 'good' ? w.better : w.worse) : 'no clear change';
        var tip = M.osLabel(o) + ': ' + M.fmtRatio(r) + ' (' + word + '), ' + x.counts.I + ' ' + (metric === 'alloc' ? 'less' : 'faster') + ' and ' + x.counts.R + ' ' + (metric === 'alloc' ? 'more' : 'slower') + ' of ' + x.n;
        var lbl = r < 1 ? '<span class="cc-val left" style="right:' + (100 - p).toFixed(2) + '%">' + esc(M.fmtRatio(r)) + '</span>' : '<span class="cc-val" style="left:' + p.toFixed(2) + '%">' + esc(M.fmtRatio(r)) + '</span>';
        return '<span class="cc-cell ' + cls + '" title="' + esc(tip) + '"><span class="cc-tag">' + esc(M.osLabel(o)) + '</span><span class="cc-plot">' +
          '<span class="cc-bar" style="left:' + left.toFixed(2) + '%;width:' + Math.max(width, 0.6).toFixed(2) + '%"></span>' + lbl + '</span></span>';
      }).join('') + '</div>';
    }).join('');
    var axis = '<div class="cc-row cc-axis" aria-hidden="true"><span class="cc-label">\u2190 .NET 11 ' + esc(w.better) + ' \u00B7 ' + esc(w.worse) + ' \u2192</span>' + oses.map(function () {
      return '<span class="cc-cell"><span class="cc-plot">' + ticks.map(function (t) { return '<span class="cc-tk mid" style="left:' + pos(t).toFixed(2) + '%">' + esc(M.fmtRatio(t)) + '</span>'; }).join('') + '</span></span>';
    }).join('') + '</div>';
    var label = '.NET 11 time divided by .NET 10 time per suite and operating system; bars left of 1.00 mean .NET 11 is ' + w.better + '. The table below lists the same numbers.';
    return '<figure class="cc cc-ratio" role="img" aria-label="' + esc(label) + '" style="--cc-panels:' + oses.length + '">' + head + body + axis + '</figure>' +
      '<p class="cc-legend"><span class="lg"><span class="cc-key good" aria-hidden="true"></span>' + esc(w.better) + '</span><span class="lg"><span class="cc-key bad" aria-hidden="true"></span>' + esc(w.worse) + '</span>' +
      '<span class="lg"><span class="cc-key bar" aria-hidden="true"></span>no clear change (the counted changes do not back the ratio)</span><span class="lg">Log scale around 1.00\u00D7</span></p>';
  }

  /** One OS against the best OS for one suite and .NET version: wins and the typical ratio to the best. */
  function machineSummary(groups, suite, tfm, oses, metric) {
    var cg = M.comparableGroups(groups, suite, 'os', tfm);
    var wins = {}, ratios = {}, n = 0;
    oses.forEach(function (o) { wins[o] = 0; ratios[o] = []; });
    M.pairAcross(cg.fresh, suite, 'os', tfm).forEach(function (pr) {
      var vals = oses.map(function (o) { return pr.cells[o] ? M.metricValue(pr.cells[o], metric) : null; });
      var w = M.pickWinner(vals, oses);
      if (!w) return;
      n++;
      w.winners.forEach(function (o) { wins[o]++; });
      oses.forEach(function (o, i) { var rt = M.ratio(vals[i], w.best); if (rt !== null) ratios[o].push(rt); });
    });
    var freshOses = cg.fresh.map(function (g) { return g.os; });
    var allRatios = n > 0 && freshOses.every(function (o) { return ratios[o].length === n; });
    var scores = {};
    freshOses.forEach(function (o) { if (allRatios) scores[o] = M.geomean(ratios[o]); });
    return { n: n, wins: wins, scores: scores, freshOses: freshOses, stale: cg.stale };
  }

  /**
   * Runtimes and OS (routes "platforms", and the old "tfm" / "os"): two summaries over every suite.
   * The per-benchmark detail lives on the Compare page, which shows all six machines in one table.
   */
  function viewPlatforms(p) {
    var groups = M.platformGroups(state.latest.groups);
    var suites = state.index.suites;
    var metric = pick(p.get('metric'), ['mean', 'alloc'], 'mean');
    var html = '<h1>Runtimes and operating systems</h1>' +
      '<p class="lead">Each suite on .NET 11 against .NET 10, and each machine against the fastest one. Summaries exclude archived deferred sort timings, which remain in Compare and Trends.</p>' +
      '<form class="controls" aria-label="Summary options" onsubmit="return false">' +
      sel('metric', 'Measure', [{ value: 'mean', label: 'Time per operation' }, { value: 'alloc', label: 'Memory per operation' }], metric) + '</form>';
    if (!suites.length) return Promise.resolve(html + emptyState('No suites have been recorded yet.'));
    var oses = M.axisValues(groups, null, 'os');
    var tfms = M.axisValues(groups, null, 'tfm');
    var excluded = [];

    var sums = {};
    suites.forEach(function (s) { sums[s] = {}; oses.forEach(function (o) { sums[s][o] = runtimeSummary(groups, s, o, metric); }); });
    html += '<section aria-labelledby="h-rt"><h2 id="h-rt">' + (metric === 'alloc' ? 'Does .NET 11 allocate less than .NET 10?' : 'Is .NET 11 faster than .NET 10?') + '</h2>' +
      ratioChart(suites, oses, sums, metric) +
      '<details class="cc-table"><summary>Table: ratios and counts per suite</summary><div class="table-wrap"><table class="summary"><caption class="sr-only">.NET 11 compared with .NET 10, per suite and operating system</caption><thead><tr><th scope="col">Suite</th>' +
      oses.map(function (o) { return '<th scope="col" class="num">' + esc(M.osLabel(o)) + '</th>'; }).join('') + '</tr></thead><tbody>' +
      suites.map(function (s) {
        return '<tr><th scope="row"><a href="' + href('suite', { s: s, metric: metric }) + '">' + esc(M.suiteTitle(state.catalog, s)) + '</a></th>' + oses.map(function (o) {
          var x = sums[s][o];
          if (x.stale.length) excluded.push(M.suiteTitle(state.catalog, s) + ' on ' + M.osLabel(o) + ': ' + staleNote(x.stale, 'tfm'));
          if (!x.n) return '<td class="num gap">–</td>';
          var main = x.rs.geomean !== null ? ratioText(x.rs.geomean, false, metric, x.counts) : x.rs.eliminated && !x.rs.introduced ? ratioText(0, false, metric) : 'n/a';
          return '<td class="num">' + main + '<small class="sub">' + num(x.counts.I) + ' ' + (metric === 'alloc' ? 'less' : 'faster') + ' · ' + num(x.counts.R) + ' ' + (metric === 'alloc' ? 'more' : 'slower') + ' of ' + num(x.n) + '</small></td>';
        }).join('') + '</tr>';
      }).join('') + '</tbody></table></div></details>' +
      '<p class="hint">The ratio is the geometric mean of .NET 11 ÷ .NET 10 over the benchmarks of the suite' + (metric === 'alloc' ? ' that allocate on both runtimes' : ' with a non-zero time on both') + '. Below 1.00× means .NET 11 ' + (metric === 'alloc' ? 'allocates less' : 'is faster') + '. ' +
      'The counts only include changes larger than the noise band (the larger of 5% and twice the relative error); \u201cno clear change\u201d means the counts do not back the ratio.' +
      (metric !== 'alloc' ? ' Benchmarks under 1 ns on both runtimes are left out of the ratio and the counts, as on the Overview.' : '') + '</p></section>';

    var msum = {}, mset = { compare: 'Suite', rows: [] };
    suites.forEach(function (s) {
      msum[s] = {};
      var row = { label: { type: M.suiteTitle(state.catalog, s) }, cells: {} };
      tfms.forEach(function (t) {
        var x = msum[s][t] = machineSummary(groups, s, t, oses, metric);
        oses.forEach(function (o) { var gm = x.scores[o]; if (gm) row.cells[o + '|' + t] = { mean: gm }; });
      });
      mset.rows.push(row);
    });
    html += '<section aria-labelledby="h-os"><h2 id="h-os">' + (metric === 'alloc' ? 'Which machine allocates least?' : 'Which machine is fastest?') + '</h2>' +
      compareChart(mset, { oses: oses, tfms: tfms }, 'mean', {
        fmt: function (v) { return v === 0 ? '0' : M.fmtRatio(v); }, unitText: 'times the best machine', keepOrder: true, bestPerRow: true,
        label: 'Ratios to the best machine over jointly comparable measurements. Bars ' + M.tfmLabel(tfms[tfms.length - 1]) + ', ticks ' + M.tfmLabel(tfms[0]) + '. The table below lists the same numbers.'
      }) +
      '<p class="cc-legend"><span class="lg"><span class="cc-key bar" aria-hidden="true"></span>' + esc(M.tfmLabel(tfms[tfms.length - 1])) + '</span>' +
      (tfms.length > 1 ? '<span class="lg"><span class="cc-key tick" aria-hidden="true"></span>' + esc(M.tfmLabel(tfms[0])) + '</span>' : '') +
      '<span class="lg"><span class="cc-key best" aria-hidden="true"></span>Lowest geometric mean</span><span class="lg">Lower ratios are better</span></p>' +
      '<details class="cc-table"><summary>Table: ratios and wins per machine</summary><div class="table-wrap"><table class="summary matrix-sum"><caption class="sr-only">Each operating system compared with the best one, per suite and .NET version</caption><thead>' +
      '<tr><th scope="col" rowspan="2">Suite</th>' + tfms.map(function (t) { return '<th scope="colgroup" colspan="' + oses.length + '" class="mx-os">' + esc(M.tfmLabel(t)) + '</th>'; }).join('') + '</tr><tr>' +
      tfms.map(function () { return oses.map(function (o, i) { return '<th scope="col" class="num' + (i === 0 ? ' mx-first' : '') + '">' + esc(M.osLabel(o)) + '</th>'; }).join(''); }).join('') + '</tr></thead><tbody>' +
      suites.map(function (s) {
        return '<tr><th scope="row"><a href="' + href('suite', { s: s, metric: metric }) + '">' + esc(M.suiteTitle(state.catalog, s)) + '</a></th>' + tfms.map(function (t) {
          var x = msum[s][t];
          if (x.stale.length) excluded.push(M.suiteTitle(state.catalog, s) + ' with ' + M.tfmLabel(t) + ': ' + staleNote(x.stale, 'os'));
          var gms = oses.map(function (o) { return x.scores[o]; });
          var top = Math.min.apply(null, gms.filter(function (g) { return g; }).concat([Infinity]));
          return oses.map(function (o, i) {
            var gm = gms[i];
            if (!x.n || x.freshOses.indexOf(o) === -1) return '<td class="num gap' + (i === 0 ? ' mx-first' : '') + '">–</td>';
            return '<td class="num' + (i === 0 ? ' mx-first' : '') + (gm === top ? ' best' : '') + '">' + (gm ? ratioText(gm, true) : 'n/a') + '<small class="sub">best in ' + num(x.wins[o]) + ' of ' + num(x.n) + '</small></td>';
          }).join('');
        }).join('') + '</tr>';
      }).join('') + '</tbody></table></div></details>' +
      '<p class="hint">For each benchmark the best machine gets 1.00× and the others their ' + (metric === 'alloc' ? 'allocation' : 'time') + ' divided by the best. Ratios are shown only when every included machine has a defined ratio for every compared case. ' +
      'Bold marks the lowest geometric mean of the row. This compares whole machines: macOS runners are Apple Silicon, Ubuntu and Windows runners are x64 virtual machines.</p></section>';
    if (excluded.length) html += '<details><summary>Left out because they were measured on another commit or job</summary><ul class="excluded">' + excluded.map(function (e) { return '<li>' + esc(e) + '</li>'; }).join('') + '</ul></details>';
    return Promise.resolve(html);
  }


  // ------------------------------------------------------------------ trends

  function lineSample(dashed) {
    return '<svg class="line-sample" width="24" height="8" viewBox="0 0 24 8" aria-hidden="true"><line x1="1" y1="4" x2="23" y2="4" stroke="currentColor" stroke-linecap="round"' +
      (dashed ? ' stroke-width="1.25" stroke-dasharray="4 3" opacity=".8"' : ' stroke-width="2"') + '/></svg>';
  }

  /** Shared legend of the small multiples: colour = OS, line = .NET version. */
  function trendLegend(datasets) {
    var oses = M.uniq(datasets.map(function (d) { return d.os; })).sort(M.sortOs);
    var tfms = M.uniq(datasets.map(function (d) { return d.tfm; })).sort(M.sortTfm);
    var jobs = M.uniq(datasets.map(function (d) { return d.job; }).filter(Boolean));
    return '<div class="legend" role="group" aria-label="Legend">' +
      oses.map(function (o) { return '<span class="lg"><span class="os-dot" style="background:' + esc(M.OS_COLOR[o] || '#777') + '" aria-hidden="true"></span>' + esc(M.osLabel(o)) + '</span>'; }).join('') +
      '<span class="lg-sep" aria-hidden="true"></span>' +
      tfms.map(function (t) { return '<span class="lg">' + lineSample(t === 'net10.0') + esc(M.tfmLabel(t)) + '</span>'; }).join('') +
      (jobs.length ? '<span class="lg">Other BenchmarkDotNet jobs (' + esc(jobs.join(', ')) + ') get their own line</span>' : '') + '</div>';
  }

  function tone(pct) { return !M.isNum(pct) ? 'neutral' : pct <= -5 ? 'good' : pct >= 5 ? 'bad' : 'neutral'; }

  /** The leg a card leads with: .NET 11 on the first OS with a change, else any leg with a change. */
  function primaryLeg(datasets) {
    var withChange = datasets.filter(function (d) { return M.isNum(d.change.pct); });
    return withChange.filter(function (d) { return d.tfm === 'net11.0' && !d.job; })[0] || withChange[0] || datasets[0];
  }

  function viewTrends(p) {
    var suites = state.index.suites;
    if (!suites.length) return Promise.resolve('<h1>Trends</h1>' + emptyState('No suites have been recorded yet.'));
    var s = pick(p.get('s'), suites, defaultSuite(suites));
    var metric = pick(p.get('metric'), ['mean', 'alloc'], 'mean');
    return loadTrend(s).then(function (trend) {
      var keys = Object.keys(trend.series || {});
      var cases = keys.map(function (key) { var c = M.splitCaseKey(key); c.key = key; c.suite = s; return c; });
      var types = M.uniq(cases.map(function (c) { return c.type; }));
      cases.sort(function (a, b) { return types.indexOf(a.type) - types.indexOf(b.type); });
      var k = keys.indexOf(p.get('k')) >= 0 ? p.get('k') : '';
      var opts = [{ value: '', label: 'All benchmarks (' + keys.length + ')' }].concat(cases.map(function (c) { return { value: c.key, label: M.classInfo(state.catalog, c.suite, c.type).title + ': ' + caseAxis(c) }; }));
      var html = '<h1>Trends</h1><p class="lead">Every benchmark across all recorded runs. The large figure is the change from the first run to the latest; a step that lasts means more than a single spike.</p>' +
        '<form class="controls" aria-label="Trend options" onsubmit="return false">' + sel('s', 'Suite', suiteOpts(suites), s) +
        sel('k', 'Benchmark', opts, k) + sel('metric', 'Metric', METRIC_OPTS, metric) + '</form>';
      if (!keys.length) return html + emptyState('No successful measurements have been recorded for this suite yet: every leg failed or only smoke-test (dry) runs exist. The Changes page lists the failures.');
      var data = {};
      cases.forEach(function (c) { data[c.key] = M.trendData(trend, c.key, metric); });
      var all = [].concat.apply([], cases.map(function (c) { return data[c.key].datasets; }));
      var runs = trend.runs.length;
      var span = runs ? M.fmtDay(trend.runs[0].timestamp) + (runs > 1 ? ' to ' + M.fmtDay(trend.runs[runs - 1].timestamp) : '') : '';
      html += '<div class="trend-head">' + trendLegend(all) + '<p class="meta">' + num(runs) + ' ' + plural(runs, 'run', 'runs') + (span ? ' \u00B7 ' + esc(span) : '') + ' \u00B7 ' + esc(metric === 'alloc' ? 'allocated per operation' : 'mean time per operation') + ', lower is better</p></div>';
      if (runs < 2) html += '<p class="notice">Only one run has been recorded for this suite so far; the trend becomes meaningful after a few runs.</p>';
      var after = [];

      function figure(d) {
        var ch = d.change;
        return M.isNum(ch.pct) ? esc(M.fmtPct(ch.pct)) : '\u2014<span class="sr-only">: fewer than two runs</span>';
      }
      /** Every series with its line sample; the lead (the one the big figure shows) is first and bold. */
      function legList(datasets, lead) {
        var rest = [lead].concat(datasets.filter(function (d) { return d !== lead; }));
        if (!lead) return '';
        return '<ul class="spark-legs">' + rest.map(function (d) {
          return '<li' + (d === lead ? ' class="is-lead"' : '') + '><span class="leg-key" style="color:' + esc(d.color) + '">' + lineSample(d.tfm === 'net10.0') + '</span>' + esc(d.label) + ' <span class="chg ' + tone(d.change.pct) + '">' + figure(d) + '</span></li>';
        }).join('') + '</ul>';
      }

      if (k) {
        var c = cases.filter(function (x) { return x.key === k; })[0];
        var d = data[k];
        var lead = primaryLeg(d.datasets);
        html += '<p class="back"><a href="' + href('trends', { s: s, metric: metric }) + '">\u2190 All benchmarks in ' + esc(M.suiteTitle(state.catalog, s)) + '</a></p>' +
          '<section class="focus-card" aria-labelledby="h-focus"><h2 id="h-focus" class="sr-only">' + esc(caseAxis(c)) + '</h2><div class="spark-top">' + benchHtml(c) +
          '<div class="spark-fig"><span class="pct ' + tone(lead.change.pct) + '">' + figure(lead) + '</span><span class="pct-label">' + esc(lead.label) + ', first to latest</span></div></div>' +
          chartBox('trend-focus', 360, 'Trend of ' + caseAxis(c) + ' across ' + runs + ' runs', 'bare') + legList(d.datasets, lead) + '</section>';
        var unit = M.columnUnit([].concat.apply([], d.datasets.map(function (x) { return x.data; })), metric);
        html += '<details open><summary>Table: values per run</summary><div class="table-wrap"><table><caption>' + esc(caseAxis(c)) + ' (' + esc(c.type + '.' + c.method) + ')</caption><thead><tr><th scope="col">Run</th>' +
          d.datasets.map(function (x) { return '<th scope="col" class="num">' + esc(x.label) + ' <small>' + esc(unit.unit) + '</small></th>'; }).join('') + '</tr></thead><tbody>' +
          d.runs.map(function (r, i) {
            return '<tr><th scope="row" class="run-cell">' + esc(M.fmtDate(r.timestamp)) + ' <span class="hw-when">' + esc(r.sha7 || '') + (r.sample ? ' \u00B7 sample' : '') + '</span></th>' +
              d.datasets.map(function (x) { return '<td class="num">' + esc(x.data[i] === null ? '\u2014' : unit.fmt(x.data[i])) + errHtml(metric !== 'alloc' && M.isNum(x.errors[i]) && x.errors[i] > 0 && x.data[i] !== null ? unit.fmt(x.errors[i]) : '') + '</td>'; }).join('') + '</tr>';
          }).join('') + '</tbody></table></div></details>';
        after.push(function () { trendChart('trend-focus', d, metric, false); });
        return { html: html, after: after };
      }

      var n = 0;
      types.forEach(function (t, ti) {
        var tc = cases.filter(function (c) { return c.type === t; });
        html += '<section class="trend-class" aria-labelledby="h-tc-' + ti + '"><h2 id="h-tc-' + ti + '">' + classHeading(t, tc) + ' <small>' + num(tc.length) + ' ' + plural(tc.length, 'benchmark', 'benchmarks') + '</small></h2><div class="multiples">' +
          tc.map(function (c) {
            var d = data[c.key], lead = primaryLeg(d.datasets), id = 'spark-' + (n++);
            after.push(function () { trendChart(id, d, metric, true); });
            var label = caseAxis(c);
            return '<article class="spark-card">' +
              '<div class="spark-top">' + benchHtml(c, { hideParams: !!commonParams(tc) }) + '<div class="spark-fig"><span class="pct ' + tone(lead.change.pct) + '">' + figure(lead) + '</span><span class="pct-label"><span class="leg-key" style="color:' + esc(lead.color) + '">' + lineSample(lead.tfm === 'net10.0') + '</span>' + esc(lead.label) + '</span></div></div>' +
              '<div class="spark-chart"><canvas id="' + id + '" role="img" aria-label="' + esc('Trend of ' + label + ': ' + lead.label + ' ' + (M.isNum(lead.change.pct) ? M.fmtPct(lead.change.pct) + ' from ' + M.fmtMetric(lead.change.first, metric) + ' to ' + M.fmtMetric(lead.change.last, metric) : 'one measurement')) + '"></canvas></div>' +
              legList(d.datasets, lead) +
              '<p class="spark-foot"><a href="' + href('trends', { s: s, k: c.key, metric: metric }) + '">Focus<span class="sr-only"> on ' + esc(label) + '</span> \u2192</a></p></article>';
          }).join('') + '</div></section>';
      });

      html += '<details><summary>Table: first and latest run per benchmark</summary><div class="table-wrap"><table><caption>First and latest ' + esc(metric === 'alloc' ? 'allocation' : 'mean time') + ' per benchmark and platform</caption><thead><tr><th scope="col">Benchmark</th><th scope="col">Platform</th><th scope="col" class="num">First</th><th scope="col" class="num">Latest</th><th scope="col" class="num">Change</th><th scope="col" class="num">Runs</th></tr></thead>' +
        cases.map(function (c) {
          var ds = data[c.key].datasets;
          return '<tbody>' + ds.map(function (d, i) {
            return '<tr>' + (i === 0 ? '<th scope="rowgroup" rowspan="' + ds.length + '">' + benchHtml(c) + '</th>' : '') + '<td>' + esc(d.label) + '</td>' +
              '<td class="num">' + esc(M.fmtMetric(d.change.first, metric)) + '</td><td class="num">' + esc(M.fmtMetric(d.change.last, metric)) + '</td>' +
              '<td class="num"><span class="chg ' + tone(d.change.pct) + '">' + figure(d) + '</span></td><td class="num">' + num(d.change.points) + '</td></tr>';
          }).join('') + '</tbody>';
        }).join('') + '</table></div></details>';
      return { html: html, after: after };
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

      var html = '<h1>Changes since the previous run</h1><p class="lead">Each result of the selected run against the previous result for the same benchmark, machine and job. Slower and faster mean the change is larger than the noise band.</p>' +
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
      if (entry.smoke) html += '<p class="notice">This is a <strong>smoke-test</strong> run (BenchmarkDotNet <code>dry</code> job: one iteration). It is compared only with earlier smoke-test runs and is not used for the latest results, trends or as a baseline.</p>';
      if (entry.superseded) html += '<p class="notice">This attempt was <strong>superseded</strong> by a later attempt of the same workflow run (<a href="' + href('changes', { run: entry.superseded }) + '">' + esc(entry.superseded) + '</a>) and is not used as a baseline.</p>';
      html += '<p id="change-count" class="hint" role="status" aria-live="polite"></p><div id="change-chart"></div><div id="change-table"></div>';

      if ((run.failures || []).length) {
        html += '<section aria-labelledby="h-fail"><h2 id="h-fail">Failed, partial or missing legs in this run</h2><ul class="fails">' +
          run.failures.map(function (f) { return '<li><strong>' + esc(M.suiteTitle(state.catalog, f.suite)) + '</strong> on ' + esc(M.osLabel(f.os) + ' \u00B7 ' + M.tfmLabel(f.tfm)) + ': ' + esc(f.message || f.stage) + '</li>'; }).join('') + '</ul></section>';
      }

      function filtered(query) {
        var ql = query.trim().toLowerCase();
        var rows = all.filter(function (r) {
          var v = r[vField];
          if (vf === 'changed' ? !(v === 'R' || v === 'I') : vf !== 'all' && v !== vf) return false;
          if (s !== 'all' && r.suite !== s) return false;
          if (os !== 'all' && r.os !== os) return false;
          if (tfm !== 'all' && r.tfm !== tfm) return false;
          if (ql && (r.suite + ' ' + M.caseLabel(r, true) + ' ' + M.shortLabel(r, state.catalog)).toLowerCase().indexOf(ql) < 0) return false;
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
        var pal = palette();
        var data = {
          labels: top.map(function (x) { return [caseAxis(x.r), M.osLabel(x.r.os) + ' \u00B7 ' + M.tfmLabel(x.r.tfm) + ' \u00B7 ' + M.fmtPct(x.pct)]; }),
          titles: top.map(function (x) { return caseTitle(x.r, M.suiteTitle(state.catalog, x.r.suite) + ' \u00B7 ' + M.osLabel(x.r.os) + ' \u00B7 ' + M.tfmLabel(x.r.tfm) + ' \u00B7 ' + M.fmtPct(x.pct)); }),
          datasets: [
            { label: 'Previous run', color: pal.older, data: top.map(function (x) { return x.prev; }), errors: top.map(function () { return null; }) },
            { label: 'This run', color: pal.newer, data: top.map(function (x) { return x.cur; }), errors: top.map(function (x) { return metric === 'alloc' ? null : x.r.error; }) }
          ]
        };
        var what = metric === 'alloc' ? 'allocated memory per operation' : 'mean time per operation';
        var caption = 'Before and after: the ' + top.length + ' largest relative changes matching the filters (' + what + (scale === 'log' ? ', logarithmic scale' : '') + '). Grey bars are the previous run, teal bars this run.';
        box.innerHTML = '<figure class="change-fig" aria-labelledby="change-fig-cap"><figcaption id="change-fig-cap" class="hint">' + esc(caption) + ' The table below lists the same numbers.</figcaption>' +
          chartBox('change-bars', Math.max(220, top.length * 48 + 96), caption) + '</figure>';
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
            return '<tr><td class="suite-cell">' + esc(M.suiteTitle(state.catalog, r.suite)) + '</td><th scope="row">' + benchHtml(r) + '</th><td class="platform">' + esc(M.osLabel(r.os) + ' \u00B7 ' + M.tfmLabel(r.tfm)) + '</td>' +
              '<td class="num prev">' + esc(M.isNum(x.prev) ? M.fmtMetric(x.prev, metric) : '\u2014') + '</td><td class="num">' + esc(M.fmtMetric(x.cur, metric)) + '</td>' +
              '<td class="num">' + esc(d === null ? '\u2014' : metric === 'alloc' ? M.fmtSignedBytes(d) : M.fmtSignedTime(d)) + '</td><td class="num">' + esc(d === null ? '\u2014' : M.fmtChangePct(x.cur, x.prev, metric)) + '</td>' +
              '<td class="num quiet">' + esc(metric === 'alloc' ? (M.isNum(x.prev) ? '\u00B15% / 16 B' : '\u2014') : (M.isNum(r.thr) ? '\u00B1' + r.thr + '%' : '\u2014')) + '</td><td>' + badge(r[vField], V) + '</td></tr>';
          }).join('') + '</tbody></table></div>' +
          (rows.length > limit ? '<p><button type="button" id="more">Show ' + num(Math.min(200, rows.length - limit)) + ' more (' + num(rows.length - limit) + ' hidden)</button></p>' : '');
        var more = document.getElementById('more');
        if (more) more.addEventListener('click', function () { limit += 200; renderTable(query); var m = document.getElementById('more'); if (m) m.focus(); });
        makeScrollRegionsFocusable();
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
      '<p class="lead">The numbers come from the <code>Benchmarks</code> GitHub Actions workflow. It runs the benchmark projects with BenchmarkDotNet on pushes to <code>master</code> that change them, when a new .NET runtime is released, and on demand.</p>' +
      readingGuide(false) +
      '<section aria-labelledby="h-method"><h2 id="h-method">How a run works</h2><ol>' +
      '<li>Every suite (a project under <code>src/main</code>) is built and run for <code>net10.0</code> and <code>net11.0</code> on <code>ubuntu-latest</code>, <code>windows-latest</code> and <code>macos-latest</code>. A leg fails when BenchmarkDotNet produced no JSON report or a benchmark case has no statistics.</li>' +
      '<li>BenchmarkDotNet writes a JSON report; a small script converts it to compact records and commits them to ' + link(REPO + '/tree/master/docs/data', '<code>docs/data</code>') + '. Planned legs that uploaded nothing are recorded as missing.</li>' +
      '<li>Each measurement is compared with the most recent earlier result for the same benchmark, parameters, OS, .NET version and BenchmarkDotNet job. Runs are ordered by their trigger time, so re-running an old workflow run slots it into history and re-compares the runs after it.</li>' +
      '<li>This site is redeployed with the new data. Raw BenchmarkDotNet output is kept as workflow artifacts for 3 days (the repository\u2019s artifact-retention limit). The code snippets come from the C# sources and the readable names from <code>scripts/benchmark-names.json</code>, both read when the site is built.</li></ol>' +
      '<p>Run a suite yourself:</p><pre><code>dotnet run -c Release -f net11.0 --project src/main/Benchmarks.Enum -- --filter \'*\' --job short</code></pre></section>' +
      '<section aria-labelledby="h-files"><h2 id="h-files">Data files</h2><ul>' +
      '<li>' + link(state.base + 'index.json', 'index.json') + ': every run with metadata and counts</li>' +
      '<li>' + link(state.base + 'latest.json', 'latest.json') + ': newest comparable result per suite, OS and .NET version</li>' +
      '<li><code>runs/&lt;timestamp&gt;_&lt;commit&gt;_r&lt;run&gt;a&lt;attempt&gt;.json</code>: one file per workflow run attempt; <code>trends/&lt;suite&gt;.json</code>: history per benchmark</li>' +
      '<li>' + link(state.base + 'catalog.json', 'catalog.json') + ': readable names, short descriptions and code of every benchmark, built from <code>src/main</code> and <code>scripts/benchmark-names.json</code></li></ul>' +
      '<p>' + num(idx.runs.length) + ' ' + plural(idx.runs.length, 'run', 'runs') + ' recorded' + (idx.updated ? ', last updated ' + esc(M.fmtDate(idx.updated)) : '') + '.</p></section>';
    return Promise.resolve(html);
  }

  // ------------------------------------------------------------------ router

  var VIEWS = {
    overview: { title: 'Overview', fn: viewOverview },
    suite: { title: 'Compare', fn: viewSuite },
    platforms: { title: 'Runtimes and OS', fn: viewPlatforms },
    tfm: { title: 'Runtimes and OS', fn: viewPlatforms, nav: 'platforms' }, // old links
    os: { title: 'Runtimes and OS', fn: viewPlatforms, nav: 'platforms' },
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
      if (Object.prototype.hasOwnProperty.call(VIEWS, route.name) ? target === (view.nav || route.name) : target === 'overview') a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    document.title = view.title + ' \u00B7 Curious Benchmarks results';
    main.setAttribute('aria-busy', 'true');
    return Promise.resolve(view.fn(route.params)).then(function (res) {
      if (seq !== renderSeq) return;
      hideTip(false);
      destroyCharts();
      var html = typeof res === 'string' ? res : res.html;
      var scrollY = opts.keepScroll ? window.scrollY : null;
      main.innerHTML = html; // every data value in html was escaped by esc()/num()/link()
      main.removeAttribute('aria-busy');
      bindControls(route);
      (res && res.after || []).forEach(function (f) { f(); });
      makeScrollRegionsFocusable();
      if (scrollY !== null) window.scrollTo(0, scrollY);
      if (focusId) { var el = document.getElementById(focusId); if (el) el.focus(); }
      else if (opts.fromNav) { var h1 = main.querySelector('h1'); if (h1) { h1.setAttribute('tabindex', '-1'); h1.focus({ preventScroll: false }); } }
    }).catch(function (err) {
      if (seq !== renderSeq) return;
      main.removeAttribute('aria-busy');
      main.innerHTML = '<h1>Couldn\u2019t load the benchmark data</h1><p class="notice">' + esc(err && err.message || err) + '</p>' +
        '<p>Check your connection and try again. If it keeps failing, the data files may be missing from this deploy; the raw results are in <a href="' + REPO + '/tree/master/docs/data">docs/data</a>.</p>' +
        '<p><button type="button" onclick="location.reload()">Try again</button></p>';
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
    bindTips();
    if (window.matchMedia) {
      var mq = window.matchMedia('(prefers-color-scheme: dark)');
      // Chart colours are read from CSS custom properties when a chart is created: redraw the view.
      var onThemeChange = function () { chartTheme(); render({ keepScroll: true }); };
      if (mq.addEventListener) mq.addEventListener('change', onThemeChange);
      else if (mq.addListener) mq.addListener(onThemeChange);
    }
    window.addEventListener('hashchange', function () { render({ fromNav: true }); });
    detectBase().then(function (index) {
      state.index = M.sanitizeIndex(index);
      reportIssues('index.json', state.index.issues);
      // the catalog holds the readable names and groupings, so the first render waits for it (it is optional: a
      // missing or broken catalog resolves to an empty one and the names fall back to readable method names)
      return Promise.all([fetchJson('latest.json'), loadCatalog()]);
    }).then(function (res) {
      var latest = res[0];
      state.latest = M.normalize(latest);
      reportIssues('latest.json', state.latest.issues);
      if (state.index.runs.some(function (r) { return r.sample; })) {
        banner.innerHTML = '<div class="wrap"><strong>Sample data.</strong> These numbers were generated locally to show how the dashboard works. The first real CI run replaces them.</div>';
        banner.hidden = false;
      }
      render();
    }).catch(function (err) {
      main.innerHTML = '<h1>Results unavailable</h1><p class="notice">' + esc(err && err.message || err) + '</p><p>If you are previewing locally, serve the repository root (for example <code>python -m http.server</code>) and open <code>/site/</code>.</p>';
    });
  }

  init();
})();
