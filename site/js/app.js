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
    return '<span class="badge ' + esc(v.cls) + '" title="' + esc(v.long || v.label) + '"><span class="glyph" aria-hidden="true">' + esc(v.icon) + '</span> ' + esc(extra || v.label) + '</span>';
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
  function metricName(metric) { return metric === 'alloc' ? 'Allocated' : 'Mean'; }

  function commitLink(sha, sha7) {
    if (!sha7) return '';
    var code = '<code>' + esc(sha7) + '</code>';
    return sha ? link(REPO + '/commit/' + encodeURIComponent(sha), code) : code;
  }

  /** "\u00B1 1.23" as quiet text (a value already in the column's unit). */
  function errHtml(text) { return text ? ' <small class="err">\u00B1\u00A0' + esc(text) + '</small>' : ''; }

  // ------------------------------------------------------------------ benchmark names and cards

  /**
   * Readable benchmark name: the human label (focusable trigger for the source card), parameters as quiet
   * meta and the exact Class.Method identifier as a muted, copyable mono line.
   * opts.suite: show the suite above it; opts.meta: an extra quiet line (e.g. "Windows \u00B7 .NET 11").
   */
  function benchHtml(r, opts) {
    opts = opts || {};
    var l = M.benchLabel(r, state.catalog);
    return '<span class="bn">' +
      (opts.suite ? '<span class="bn-suite">' + esc(M.shortSuite(r.suite)) + '</span>' : '') +
      '<span class="bn-line"><button type="button" class="bn-title" aria-expanded="false" data-s="' + esc(r.suite) + '" data-t="' + esc(r.type) + '" data-m="' + esc(r.method) + '">' + esc(l.title) + '</button>' +
      (l.params && !opts.hideParams ? ' <span class="bn-params">' + esc(l.params) + '</span>' : '') + '</span>' +
      '<code class="bn-id">' + idHtml(l.id) + '</code>' +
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
    if (!hit) return id + '<p class="tip-note">No source notes for this benchmark.</p>';
    var e = hit.entry;
    var html = id;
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
      newer: cssVar('--series-new', '#0f7b6c'), older: cssVar('--series-old', '#b3b3ba'), surface: cssVar('--surface', '#fff')
    };
  }
  var MONO = 'ui-monospace, "Cascadia Mono", "SF Mono", SFMono-Regular, Consolas, "Liberation Mono", monospace';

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
              maxTicksLimit: narrow ? 4 : 8, autoSkipPadding: 12, maxRotation: 0, font: { family: MONO }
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
            ticks: { maxTicksLimit: compact ? 3 : 6, font: { family: MONO }, callback: function (v) { return M.fmtMetric(Number(v), metric); } }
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
    return esc(t) + (common ? ' <small>' + esc(M.paramsLabel(common)) + '</small>' : '');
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
        ' \u00B7 job ' + esc(entry.job || 'n/a') + runTags(entry) + '</p>' +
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
            '<span class="fig' + (item[1] ? '' : ' zero') + '">' + num(item[1]) + '</span>' +
            '<span class="fig-label"><span class="glyph ' + esc(v.cls) + '" aria-hidden="true">' + esc(v.icon) + '</span> ' + esc(v.label) + '</span></a></li>';
        }).join('') + '</ul>' +
        (segments ? '<div class="gauge" aria-hidden="true"><div class="verdict-bar">' + segments + '</div>' +
          '<div class="gauge-scale"><span style="left:0">0</span><span style="left:25%">25</span><span style="left:50%">50</span><span style="left:75%">75</span><span style="left:100%">100%</span></div></div>' : '') +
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
              '<span class="heat-counts"><span class="glyph bad" aria-hidden="true">\u25B2</span> ' + num(cell.R) + ' slower \u00B7 <span class="glyph good" aria-hidden="true">\u25BC</span> ' + num(cell.I) + ' faster</span>' +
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
        '<p class="more"><a href="' + href('changes', { run: entry.id }) + '">All changes \u2192</a></p></section>';

      // Suites
      var snap = state.latest.groups;
      html += '<section aria-labelledby="h-suites"><h2 id="h-suites">Suites</h2><div class="table-wrap"><table><thead><tr><th scope="col">Suite</th><th scope="col" class="num">Benchmarks</th><th scope="col">Platforms with results</th><th scope="col">Last measured</th><th scope="col">Explore</th></tr></thead><tbody>' +
        idx.suites.map(function (s) {
          var gs = snap.filter(function (g) { return g.suite === s; });
          var keys = M.uniq(M.flatten(gs).map(M.caseKey));
          var last = gs.map(function (g) { return g.timestamp || ''; }).sort().pop();
          return '<tr><th scope="row"><a href="' + href('suite', { s: s }) + '">' + esc(M.shortSuite(s)) + '</a></th><td class="num">' + num(keys.length) + '</td><td>' + num(gs.length) + ' of 6</td><td class="when">' + esc(last ? M.fmtDate(last) : 'never') + '</td>' +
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
      '<li><strong>Slower / Faster</strong> compare a measurement with the most recent earlier run on the same OS and .NET version <strong>with the same BenchmarkDotNet job</strong>. ' +
      'A change is only flagged when it exceeds the <strong>noise band</strong>: the larger of 5% and twice the relative error of either run. Everything else is shown as \u201cwithin noise\u201d. ' +
      '<strong>Unavailable</strong> means the run produced no measurement for that benchmark (for example it threw or timed out).</li>' +
      '<li><strong>Benchmark names</strong> are shown as readable labels. Hover, focus or tap a name to see what the benchmark does and its code; the exact <code>Class.Method</code> identifier is the muted line below it.</li>' +
      '<li><strong>Caveat: shared CI machines are noisy.</strong> GitHub-hosted runners are virtual machines shared with other workloads, and the hardware behind a label can change between runs. ' +
      'Treat single flagged changes as hints, look at the <a href="#/trends">trend</a> before drawing conclusions, and re-run locally for decisions. Runs of the <code>dry</code> job (a single iteration) are <strong>smoke tests</strong>: they are listed under Changes but never used for the latest results, trends or as a baseline.</li>' +
      '<li><strong>Cross-version and cross-platform</strong> comparisons only use results of the same commit and job; results left over from an older commit are listed separately instead of being compared. They compare whole machines (CPU, virtualisation, OS), not just operating systems: macOS runners are Apple Silicon (arm64), Ubuntu and Windows runners are x64.</li>' +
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

  /**
   * Suites: one chart per benchmark class with every operating system side by side (one bar per OS, in the
   * Okabe-Ito OS colours) for one .NET version. The .NET version stays a select instead of doubling the bars:
   * six bars per method would bury the platform comparison, and .NET 10 vs 11 has its own page.
   */
  function viewSuite(p) {
    var groups = state.latest.groups;
    var suites = state.index.suites;
    if (!suites.length) return Promise.resolve('<h1>Suites</h1>' + emptyState('No suites have been recorded yet.'));
    var s = pick(p.get('s'), suites, defaultSuite(suites));
    var tfms = M.axisValues(groups, s, 'tfm');
    var tfm = pick(p.get('tfm'), tfms, 'net11.0');
    var metric = pick(p.get('metric'), ['mean', 'alloc'], 'mean');
    var scale = pick(p.get('scale'), ['linear', 'log'], 'linear');
    var gs = groups.filter(function (x) { return x.suite === s && x.tfm === tfm; }).sort(function (a, b) { return M.sortOs(a.os, b.os); });
    var present = gs.map(function (g) { return g.os; });
    var allOs = M.OS_ORDER.slice();
    present.forEach(function (o) { if (allOs.indexOf(o) < 0) allOs.push(o); });
    var missingOs = allOs.filter(function (o) { return present.indexOf(o) < 0; });
    var after = [];
    var html = '<h1>' + esc(M.shortSuite(s)) + ' <small>suite</small></h1>' +
      '<p class="lead">Each chart compares the methods of one benchmark class on every operating system: one bar per OS, for the selected .NET version. ' +
      link(REPO + '/tree/master/src/main/' + encodeURIComponent(s), 'What does this suite measure?') + '</p>' +
      '<form class="controls" aria-label="Chart options" onsubmit="return false">' +
      sel('s', 'Suite', suiteOpts(suites), s) + sel('tfm', '.NET version', tfmOpts(tfms.length ? tfms : ['net11.0']), tfm) +
      sel('metric', 'Metric', METRIC_OPTS, metric) + sel('scale', 'Scale', SCALE_OPTS, scale) + '</form><p class="hint">' + esc(metricHelp(metric)) + ' Logarithmic scale helps when bars differ by orders of magnitude.</p>';
    if (!gs.length || !gs.some(function (g) { return g.rows.length; })) {
      return Promise.resolve(html + emptyState(tfms.length
        ? 'No results for this suite with ' + M.tfmLabel(tfm) + ' yet.'
        : 'No comparable results for this suite yet: every leg failed or only smoke-test (dry) runs exist. The Changes page lists failures and smoke runs.'));
    }
    var shas = M.uniq(gs.map(function (g) { return (g.sha7 || '?') + '/' + (g.job || '?'); }));
    html += '<ul class="hw" aria-label="Machines">' + gs.map(function (g) {
      return '<li><span class="os-dot" style="background:' + esc(M.OS_COLOR[g.os] || '#777') + '" aria-hidden="true"></span><strong>' + esc(M.osLabel(g.os)) + '</strong> ' +
        esc([g.arch, g.runtime, g.cpu].filter(Boolean).join(' \u00B7 ')) + ' <span class="hw-when">' + esc(M.fmtDate(g.timestamp)) + (g.sha7 ? ' \u00B7 commit ' : '') + '</span>' + commitLink(g.sha, g.sha7) +
        (g.job ? ' <span class="hw-when">\u00B7 ' + esc(g.job) + ' job</span>' : '') + (g.sample ? ' <span class="pill sample">sample</span>' : '') + '</li>';
    }).join('') + missingOs.map(function (o) {
      return '<li class="hw-missing"><span class="os-dot missing" style="border-color:' + esc(M.OS_COLOR[o] || '#777') + '" aria-hidden="true"></span><strong>' + esc(M.osLabel(o)) + '</strong> no ' + esc(M.tfmLabel(tfm)) + ' result in the latest data</li>';
    }).join('') + '</ul>';
    if (shas.length > 1) html += '<p class="notice">These platforms were measured on different commits or BenchmarkDotNet jobs, so part of a difference can come from code changes. The <a href="' + href('os', { s: s, tfm: tfm, metric: metric }) + '">Platforms</a> page only compares results of the same commit.</p>';

    var pairs = M.pairAcross(gs, s, 'os', tfm);
    var types = M.uniq(pairs.map(function (pr) { return pr.type; }));
    types.forEach(function (t, i) {
      var tp = pairs.filter(function (pr) { return pr.type === t; }).map(function (pr) { pr.suite = s; return pr; });
      var data = {
        labels: axisLabels(tp),
        titles: tp.map(function (pr) { return caseTitle(pr, M.tfmLabel(tfm)); }),
        datasets: allOs.map(function (o) {
          var vals = tp.map(function (pr) { return pr.cells[o] ? M.metricValue(pr.cells[o], metric) : null; });
          var none = !vals.some(M.isNum);
          return { label: M.osLabel(o) + (none ? ' (no data)' : ''), color: M.OS_COLOR[o] || '#777', missing: none, data: vals, errors: tp.map(function (pr) { return pr.cells[o] && metric !== 'alloc' ? pr.cells[o].error : null; }) };
        })
      };
      var gaps = allOs.filter(function (o) { return present.indexOf(o) >= 0; }).map(function (o) {
        var n = tp.filter(function (pr) { return !pr.cells[o] || !M.isNum(M.metricValue(pr.cells[o], metric)); }).length;
        return n ? M.osLabel(o) + ' has no value for ' + n + ' of ' + tp.length : null;
      }).filter(Boolean);
      var note = (missingOs.length ? 'No ' + missingOs.map(M.osLabel).join(' or ') + ' results for ' + M.tfmLabel(tfm) + ' yet; ' + plural(missingOs.length, 'its bars are', 'their bars are') + ' left as gaps.' : '') +
        (gaps.length ? (missingOs.length ? ' ' : '') + gaps.join('; ') + ' (shown as gaps).' : '');
      var id = 'chart-' + i;
      var unit = M.columnUnit([].concat.apply([], tp.map(function (pr) { return allOs.map(function (o) { return pr.cells[o] ? M.metricValue(pr.cells[o], metric) : null; }); })), metric);
      var table = '<div class="table-wrap"><table><caption>' + esc(t) + ': ' + esc(metric === 'alloc' ? 'allocated per operation' : 'mean time per operation') + ' with ' + esc(M.tfmLabel(tfm)) + '</caption><thead><tr><th scope="col">Benchmark</th>' +
        allOs.map(function (o) { return '<th scope="col" class="num">' + esc(M.osLabel(o)) + ' <small>' + esc(unit.unit) + '</small></th>'; }).join('') + '</tr></thead><tbody>' +
        tp.map(function (pr) {
          return '<tr><th scope="row">' + benchHtml(pr) + '</th>' + allOs.map(function (o) {
            var r = pr.cells[o];
            if (!r) return '<td class="num gap">\u2014<span class="sr-only"> no result</span></td>';
            var v = M.metricValue(r, metric);
            var prev = metric === 'alloc' ? r.prevAlloc : r.prevMean;
            var verdict = metric === 'alloc' ? r.va : r.v;
            var pctText = M.isNum(prev) ? M.fmtChangePct(v, prev, metric) : '';
            var V = (metric === 'alloc' ? M.ALLOC_VERDICT : M.VERDICT)[verdict] || M.VERDICT.N;
            return '<td class="num">' + esc(unit.fmt(v)) + errHtml(metric !== 'alloc' && M.isNum(r.error) && r.error > 0 ? unit.fmt(r.error) : '') +
              (pctText ? '<span class="chg ' + esc(V.cls) + '" title="' + esc((V.long || V.label) + ' (vs previous run)') + '"><span aria-hidden="true">' + esc(V.icon) + '</span> ' + esc(pctText) + '<span class="sr-only"> vs previous run, ' + esc(V.label.toLowerCase()) + '</span></span>' : '') + '</td>';
          }).join('') + '</tr>';
        }).join('') + '</tbody></table></div>';
      html += '<section class="bench" aria-labelledby="h-' + id + '"><h2 id="h-' + id + '">' + classHeading(t, tp) + '</h2>' +
        chartBox(id, barHeight(data), (metric === 'alloc' ? 'Allocated memory' : 'Mean time') + ' of ' + t + ' methods per operating system with ' + M.tfmLabel(tfm)) +
        (note ? '<p class="hint chart-note">' + esc(note) + '</p>' : '') +
        '<details open><summary>Table: ' + esc(t) + ' per operating system</summary>' + table + '<p class="hint">Small figures under a value: change vs the previous run on that OS (\u25B2 slower, \u25BC faster, \u2248 within noise).</p></details>' +
        '<details><summary>All statistics: ' + esc(t) + '</summary>' + gs.map(function (g) {
          var rows = g.rows.filter(function (r) { return r.type === t; });
          return rows.length ? resultTable(rows, M.osLabel(g.os) + ', ' + M.tfmLabel(tfm)) : '';
        }).join('') + '</details></section>';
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
    var staleCol = '<th scope="col">Excluded <small>older commit or other job</small></th>';
    function staleCell(x) {
      var label = axis === 'tfm' ? M.tfmLabel : M.osLabel;
      return '<td>' + (x.stale.length ? esc(x.stale.map(function (g) { return label(g[axis]); }).join(', ')) : '\u2014') + '</td>';
    }
    if (axis === 'tfm') {
      return '<div class="table-wrap"><table><caption>Summary by suite (' + esc(M.osLabel(fixed)) + ')</caption><thead><tr><th scope="col">Suite</th><th scope="col" class="num">Compared</th>' +
        '<th scope="col" class="num">' + (metric === 'alloc' ? 'Less memory' : 'Faster') + ' on .NET 11</th><th scope="col" class="num">' + (metric === 'alloc' ? 'More memory' : 'Slower') + ' on .NET 11</th><th scope="col" class="num">' + (metric === 'alloc' ? 'Same memory' : 'Similar') + '</th><th scope="col" class="num">' + (metric === 'alloc' ? 'Typical allocation ratio <small>.NET 11 / .NET 10, non-zero pairs</small>' : 'Typical time ratio <small>.NET 11 / .NET 10</small>') + '</th>' + staleCol + '</tr></thead><tbody>' +
        rows.map(function (x) {
          var c = { R: 0, I: 0, U: 0 }, pairs = [];
          x.pairs.forEach(function (pr) {
            var a = pr.cells['net10.0'], b = pr.cells['net11.0'];
            if (!a || !b) return;
            var v = M.classify(a, b, metric); if (v) c[v]++;
            pairs.push([M.metricValue(b, metric), M.metricValue(a, metric)]);
          });
          var rs = M.ratioSummary(pairs);
          var mainText = rs.geomean !== null
            ? ratioText(rs.geomean, false, metric) + '<small class="sub">geomean of ' + num(rs.positive) + ' non-zero pair' + (rs.positive === 1 ? '' : 's') + '</small>'
            : rs.eliminated && !rs.introduced ? ratioText(0, false, metric) : 'n/a';
          var notes = M.ratioNotes(rs, metric);
          return '<tr><th scope="row"><a href="' + href('tfm', { s: x.suite, os: fixed, metric: metric }) + '">' + esc(M.shortSuite(x.suite)) + '</a></th><td class="num">' + num(c.R + c.I + c.U) + '</td>' +
            '<td class="num">' + num(c.I) + '</td><td class="num">' + num(c.R) + '</td><td class="num">' + num(c.U) + '</td><td class="num">' + mainText + notes.map(function (t) { return '<small class="sub">' + esc(t) + '</small>'; }).join('') + '</td>' + staleCell(x) + '</tr>';
        }).join('') + '</tbody></table></div><p class="hint">' + (metric === 'alloc'
          ? '\u201cTypical allocation ratio\u201d is the geometric mean of .NET 11 \u00F7 .NET 10 allocated bytes over the benchmarks that allocate on <strong>both</strong> runtimes (non-zero pairs only): below 1.00\u00D7 means .NET 11 allocates less. A benchmark whose allocations .NET 11 removed completely (ratio 0) is counted as an \u201celiminated allocation\u201d, one that allocates only on .NET 11 (0 B on .NET 10) as a \u201cnew allocation\u201d, and one that allocates nothing on either as \u201callocation-free on both\u201d; zero values do not fit a geometric mean, so they are listed next to it instead.'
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
            var note = undef[o] ? '<small class="sub">' + num(undef[o]) + (metric === 'alloc' ? ' allocate where the best OS allocates 0\u00A0B' : ' n/a: best is 0') + '</small>' : '';
            return '<td class="num">' + (gm ? ratioText(gm, true) : 'n/a') + note + '</td>';
          }).join('') + staleCell(x) + '</tr>';
      }).join('') + '</tbody></table></div><p class="hint">\u201cTypical\u201d is the geometric mean of (' + (metric === 'alloc' ? 'allocated bytes' : 'mean time') + ' on that OS \u00F7 best value) per benchmark: 1.00\u00D7 means it was always the best' + (metric === 'alloc' ? ' (allocated the least; 0\u00A0B counts as best)' : '') + '. A winner needs at least two measurements; ties count for every tied OS; ratios against a best value of zero are not defined, so they are counted next to the typical value instead.</p>';
  }

  function ratioText(r, plain, metric) {
    var t = esc(M.fmtRatio(r));
    if (plain) return t;
    if (r === 0) return '<span class="good-text">' + t + '</span>';
    var w = M.ratioWords(metric), tone = M.ratioTone(r);
    if (tone === 'good') return '<span class="good-text">' + t + ' <small>' + w.better + '</small></span>';
    if (tone === 'bad') return '<span class="bad-text">' + t + ' <small>' + w.worse + '</small></span>';
    return t + ' <small>' + w.same + '</small>';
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
    var pal = palette();
    var colors = axis === 'tfm' ? { 'net10.0': pal.older, 'net11.0': pal.newer } : M.OS_COLOR;
    var label = axis === 'tfm' ? M.tfmLabel : M.osLabel;
    var title = axis === 'tfm' ? '.NET 10 vs .NET 11' : 'Cross-platform comparison';
    if (!suites.length) return Promise.resolve('<h1>' + title + '</h1>' + emptyState('No suites have been recorded yet.'));
    var s = pick(p.get('s'), suites, defaultSuite(suites));
    var intro = axis === 'tfm'
      ? 'The same benchmarks compiled for and run on .NET 10 (LTS) and .NET 11 (STS), on the same kind of machine, from the same commit and BenchmarkDotNet job. Shorter .NET 11 bars mean the new runtime made that code faster.'
      : 'The same benchmarks with the same .NET version on Ubuntu, Windows and macOS runners, from the same commit and BenchmarkDotNet job. This compares whole machines (CPU, virtualisation and OS), not only operating systems: macOS runners are Apple Silicon (arm64), Ubuntu and Windows are x64 virtual machines.';
    var html = '<h1>' + title + '</h1><p class="lead">' + esc(intro) + '</p>' +
      '<form class="controls" aria-label="Comparison options" onsubmit="return false">' + sel('s', 'Suite', suiteOpts(suites), s) +
      (axis === 'tfm' ? sel('os', 'Operating system', osOpts(fixedVals.length ? fixedVals : ['ubuntu']), fixed) : sel('tfm', '.NET version', tfmOpts(fixedVals.length ? fixedVals : ['net11.0']), fixed)) +
      sel('metric', 'Metric', METRIC_OPTS, metric) + sel('scale', 'Scale', SCALE_OPTS, scale) + '</form><p class="hint">' + esc(metricHelp(metric)) + '</p>';

    html += '<section aria-labelledby="h-sum"><h2 id="h-sum">All suites at a glance</h2>' + (axisSummary(groups, axis, fixed, values, metric) || '<p class="hint">No comparable results yet.</p>') + '</section>';

    var cg = M.comparableGroups(groups, s, axis, fixed);
    var pairs = M.pairAcross(cg.fresh, s, axis, fixed).map(function (pr) { pr.suite = s; return pr; });
    var present = values.filter(function (v) { return pairs.some(function (pr) { return pr.cells[v]; }); });
    var hw = cg.fresh.concat(cg.stale).sort(function (a, b) { return axis === 'os' ? M.sortOs(a.os, b.os) : M.sortTfm(a.tfm, b.tfm); });
    html += '<h2>' + esc(M.shortSuite(s)) + '</h2>';
    if (hw.length) {
      html += '<ul class="hw">' + hw.map(function (g) {
        var isStale = cg.stale.indexOf(g) >= 0;
        return '<li><span class="os-dot" style="background:' + esc(colors[g[axis]] || '#777') + '" aria-hidden="true"></span><strong>' + esc(label(g[axis])) + '</strong> ' + esc([g.runtime, g.arch, g.cpu].filter(Boolean).join(' \u00B7 ')) +
          ' <span class="hw-when">' + esc(M.fmtDate(g.timestamp)) + ' \u00B7 commit ' + esc(g.sha7 || '?') + ' \u00B7 ' + esc(g.job || '?') + ' job</span>' +
          (isStale ? ' <span class="pill stale">older commit, not compared</span>' : '') + '</li>';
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
        labels: axisLabels(tp),
        titles: tp.map(function (pr) { return caseTitle(pr, axis === 'tfm' ? M.osLabel(fixed) : M.tfmLabel(fixed)); }),
        datasets: present.map(function (v) {
          return { label: label(v), color: colors[v] || '#777', data: tp.map(function (pr) { return pr.cells[v] ? M.metricValue(pr.cells[v], metric) : null; }), errors: tp.map(function (pr) { return pr.cells[v] && metric !== 'alloc' ? pr.cells[v].error : null; }) };
        })
      };
      var unit = M.columnUnit([].concat.apply([], tp.map(function (pr) { return present.map(function (v) { return pr.cells[v] ? M.metricValue(pr.cells[v], metric) : null; }); })), metric);
      var id = 'cmp-' + i;
      var table = '<div class="table-wrap"><table><caption>' + esc(t) + '</caption><thead><tr><th scope="col">Benchmark</th>' +
        present.map(function (v) { return '<th scope="col" class="num">' + esc(label(v)) + ' <small>' + esc(unit.unit) + '</small></th>'; }).join('') +
        (axis === 'tfm' ? '<th scope="col" class="num">.NET 11 vs .NET 10</th><th scope="col">Result</th>' : '<th scope="col">' + (metric === 'alloc' ? 'Least memory' : 'Fastest') + '</th>') + '</tr></thead><tbody>' +
        tp.map(function (pr) {
          var cellsHtml = present.map(function (v) { var r = pr.cells[v]; return '<td class="num">' + esc(r ? unit.fmt(M.metricValue(r, metric)) : 'n/a') + errHtml(r && metric !== 'alloc' && M.isNum(r.error) && r.error > 0 ? unit.fmt(r.error) : '') + '</td>'; }).join('');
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
          return '<tr><th scope="row">' + benchHtml(pr) + '</th>' + cellsHtml + tail + '</tr>';
        }).join('') + '</tbody></table></div>';
      html += '<section class="bench" aria-labelledby="h-' + id + '"><h3 id="h-' + id + '">' + classHeading(t, tp) + '</h3>' +
        chartBox(id, barHeight(data), title + ': ' + t) + '<details open><summary>Table: ' + esc(t) + '</summary>' + table + '</details></section>';
      after.push(function () { barChart(id, data, metric, scale); });
    });
    return Promise.resolve({ html: html, after: after });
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
      var opts = [{ value: '', label: 'All benchmarks (' + keys.length + ')' }].concat(cases.map(function (c) { return { value: c.key, label: caseAxis(c) + ' \u00B7 ' + c.type }; }));
      var html = '<h1>Trends</h1><p class="lead">Every benchmark across all recorded runs, one small chart each, grouped by class. Colour is the operating system; ' +
        '.NET 11 is the solid line, .NET 10 the thin dashed one. The figure beside each chart is the change from the first to the latest run. ' +
        'Shared CI machines wobble from run to run, so trust lasting steps more than single spikes. Smoke-test (dry) and superseded runs are not included.</p>' +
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
        html += '<p class="back"><a href="' + href('trends', { s: s, metric: metric }) + '">\u2190 All benchmarks in ' + esc(M.shortSuite(s)) + '</a></p>' +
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
      if (entry.smoke) html += '<p class="notice">This is a <strong>smoke-test</strong> run (BenchmarkDotNet <code>dry</code> job: one iteration). It is compared only with earlier smoke-test runs and is not used for the latest results, trends or as a baseline.</p>';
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
          titles: top.map(function (x) { return caseTitle(x.r, M.shortSuite(x.r.suite) + ' \u00B7 ' + M.osLabel(x.r.os) + ' \u00B7 ' + M.tfmLabel(x.r.tfm) + ' \u00B7 ' + M.fmtPct(x.pct)); }),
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
            return '<tr><td class="suite-cell">' + esc(M.shortSuite(r.suite)) + '</td><th scope="row">' + benchHtml(r) + '</th><td class="platform">' + esc(M.osLabel(r.os) + ' \u00B7 ' + M.tfmLabel(r.tfm)) + '</td>' +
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
      '<p class="lead">The numbers come from the <code>Benchmarks</code> GitHub Actions workflow, which runs every benchmark project with BenchmarkDotNet on each push to <code>master</code>, every week, and on demand.</p>' +
      readingGuide(false) +
      '<section aria-labelledby="h-method"><h2 id="h-method">How a run works</h2><ol>' +
      '<li>Every suite (a project under <code>src/main</code>) is built and run for <code>net10.0</code> and <code>net11.0</code> on <code>ubuntu-latest</code>, <code>windows-latest</code> and <code>macos-latest</code>. A leg fails when BenchmarkDotNet produced no JSON report or a benchmark case has no statistics.</li>' +
      '<li>BenchmarkDotNet writes a JSON report; a small script converts it to compact records and commits them to ' + link(REPO + '/tree/master/docs/data', '<code>docs/data</code>') + '. Planned legs that uploaded nothing are recorded as missing.</li>' +
      '<li>Each measurement is compared with the most recent earlier result for the same benchmark, parameters, OS, .NET version and BenchmarkDotNet job. Runs are ordered by their trigger time, so re-running an old workflow run slots it into history and re-compares the runs after it.</li>' +
      '<li>This site is redeployed with the new data. Raw BenchmarkDotNet output is kept as workflow artifacts for 3 days (the repository\u2019s artifact-retention limit). Benchmark names, summaries and code snippets are read from the C# sources when the site is built.</li></ol>' +
      '<p>Run a suite yourself:</p><pre><code>dotnet run -c Release -f net11.0 --project src/main/Benchmarks.Enum -- --filter \'*\' --job short</code></pre></section>' +
      '<section aria-labelledby="h-files"><h2 id="h-files">Data files</h2><ul>' +
      '<li>' + link(state.base + 'index.json', 'index.json') + ': every run with metadata and counts</li>' +
      '<li>' + link(state.base + 'latest.json', 'latest.json') + ': newest comparable result per suite, OS and .NET version</li>' +
      '<li><code>runs/&lt;timestamp&gt;_&lt;commit&gt;_r&lt;run&gt;a&lt;attempt&gt;.json</code>: one file per workflow run attempt; <code>trends/&lt;suite&gt;.json</code>: history per benchmark</li>' +
      '<li>' + link(state.base + 'catalog.json', 'catalog.json') + ': readable names, summaries and code of every benchmark method, generated from <code>src/main</code> at build time</li></ul>' +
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
      loadCatalog(); // optional; the cards wait for it, the labels do not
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
