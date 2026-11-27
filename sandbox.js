/* In-browser sandbox for candidate JavaScript.
   Layers (best-effort isolation - see README for what a production deployment needs):
     1. Syntax check by compiling (never executing) in the main thread + a token deny-list gate.
     2. Execution inside a dedicated Web Worker: no DOM, no localStorage/sessionStorage, no cookies.
     3. Network/IO globals removed inside the worker; Function.prototype.constructor neutralised.
     4. Per-test watchdog: if a test does not report within 1.5 s the worker is terminated (kills infinite loops).
        After 2 stalls the remaining tests are skipped.
     5. A bounded queue (max 3 workers at a time) so bursts cannot exhaust the browser. */
(function () {
  const QB = (window.QB = window.QB || {});

  const DENY = /\b(eval|Function|globalThis|self|window|document|importScripts|fetch|XMLHttpRequest|WebSocket|EventSource|postMessage|indexedDB|localStorage|sessionStorage|caches|navigator|Worker|SharedWorker|Reflect|Proxy|constructor|__proto__|prototype|require|process|import|setTimeout|setInterval|Atomics|SharedArrayBuffer)\b/g;

  function stripCommentsAndStrings(code) {
    return code
      .replace(/\/\*[\s\S]*?\*\//g, ' ')
      .replace(/(^|[^:\\])\/\/.*$/gm, '$1 ');
  }

  function staticCheck(code) {
    const problems = [];
    try {
      new Function(code); // compiles only; never invoked
    } catch (e) {
      if (e instanceof SyntaxError) return ['SyntaxError: ' + e.message];
    }
    const found = new Set();
    const cleaned = stripCommentsAndStrings(code).replace(/'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\.|[^`\\])*`/g, '""');
    let m;
    DENY.lastIndex = 0;
    while ((m = DENY.exec(cleaned))) found.add(m[1]);
    for (const w of found) problems.push(`use of '${w}' is not allowed`);
    return problems.sort();
  }

  const WORKER_SRC = `
    const NET = ['fetch','XMLHttpRequest','WebSocket','EventSource','importScripts','indexedDB','caches','navigator','Worker','SharedWorker','BroadcastChannel'];
    const post = self.postMessage.bind(self);
    const FunctionRef = Function;
    for (const n of NET) { try { Object.defineProperty(self, n, { value: undefined, configurable: true }); } catch (e) {} }
    const blocked = function () { throw new Error('blocked'); };
    for (const proto of [Function.prototype, Object.getPrototypeOf(async function () {}), Object.getPrototypeOf(function* () {})]) {
      try { Object.defineProperty(proto, 'constructor', { value: blocked }); } catch (e) {}
    }
    self.onmessage = (ev) => {
      const { code, fn, tests } = ev.data;
      let f;
      try {
        const shadow = ['fetch','XMLHttpRequest','WebSocket','postMessage','self','globalThis'];
        const factory = new FunctionRef(...shadow, '"use strict";\\n' + code + '\\n;return (typeof ' + fn + ' === "function") ? ' + fn + ' : undefined;');
        f = factory();
        if (typeof f !== 'function') post({ type: 'load', error: "function '" + fn + "' is not defined" });
        else post({ type: 'load', error: null });
      } catch (e) { post({ type: 'load', error: String(e && e.name || 'Error') + ': ' + String(e && e.message || e) }); f = null; }
      for (const t of tests) {
        const row = { id: t.id, passed: false, got: null, error: null, ms: 0 };
        if (typeof f !== 'function') { row.error = 'function not available'; post({ type: 'row', row }); continue; }
        const t0 = performance.now();
        try {
          const value = f(...JSON.parse(JSON.stringify(t.args)));
          let got;
          try { got = JSON.stringify(value); } catch (e) { throw new TypeError('return value is not JSON-serialisable'); }
          row.got = got === undefined ? 'undefined' : got.slice(0, 200);
          row.passed = got !== undefined && got === JSON.stringify(t.expected);
        } catch (e) { row.error = (String(e && e.name || 'Error') + ': ' + String(e && e.message || e)).slice(0, 200); }
        row.ms = Math.round((performance.now() - t0) * 100) / 100;
        post({ type: 'row', row });
      }
      post({ type: 'done' });
    };`;

  let workerUrl = null;
  function getUrl() {
    if (!workerUrl) workerUrl = URL.createObjectURL(new Blob([WORKER_SRC], { type: 'text/javascript' }));
    return workerUrl;
  }

  const stats = { runs: 0, failures: 0, totalMs: 0, peakQueue: 0, workers: 3 };
  let active = 0;
  const waiting = [];
  function acquire() {
    return new Promise((res) => {
      if (active < stats.workers) { active++; res(); } else { waiting.push(res); stats.peakQueue = Math.max(stats.peakQueue, waiting.length); }
    });
  }
  function release() {
    const next = waiting.shift();
    if (next) next(); else active--;
  }

  // Runs `tests` in one worker. Resolves with rows reported and whether it stalled.
  function runOnce(code, fn, tests) {
    return new Promise((resolve) => {
      let worker;
      try { worker = new Worker(getUrl()); } catch (e) { resolve({ rows: [], stalled: false, fatal: 'Cannot start sandbox worker: ' + e.message, loadError: null }); return; }
      const rows = [];
      let loadError = null, timer = null, finished = false;
      const end = (stalled, fatal) => { if (finished) return; finished = true; clearTimeout(timer); worker.terminate(); resolve({ rows, stalled, fatal: fatal || null, loadError }); };
      const arm = (ms) => { clearTimeout(timer); timer = setTimeout(() => end(true), ms); };
      worker.onmessage = (ev) => {
        const m = ev.data;
        if (m.type === 'load') { loadError = m.error; arm(1500); }
        else if (m.type === 'row') { rows.push(m.row); arm(1500); }
        else if (m.type === 'done') end(false);
      };
      worker.onerror = (e) => end(false, 'Worker error: ' + (e.message || 'unknown'));
      arm(4000);
      worker.postMessage({ code, fn, tests: tests.map((t) => ({ id: t.id, args: t.args, expected: t.expected })) });
    });
  }

  async function runSync(code, fn, tests) {
    const t0 = performance.now();
    const violations = staticCheck(code);
    if (violations.length) {
      return { ok: false, blocked: true, error: violations.join('; '), results: tests.map((t) => ({ id: t.id, passed: false, got: null, ms: 0, error: 'Blocked: ' + violations[0] })) };
    }
    let remaining = tests.slice(), rows = [], timeouts = 0, loadError = null, fatal = null;
    while (remaining.length) {
      if (timeouts >= 2) { rows.push(...remaining.map((t) => ({ id: t.id, passed: false, got: null, ms: 0, error: 'Skipped: repeated timeouts' }))); break; }
      const r = await runOnce(code, fn, remaining);
      if (r.loadError) loadError = r.loadError;
      rows.push(...r.rows);
      remaining = remaining.slice(r.rows.length);
      if (r.fatal) { fatal = r.fatal; rows.push(...remaining.map((t) => ({ id: t.id, passed: false, got: null, ms: 0, error: 'Runner error' }))); break; }
      if (r.stalled) {
        timeouts++;
        if (remaining.length) { rows.push({ id: remaining[0].id, passed: false, got: null, ms: 1500, error: 'Timed out (>1.5s)' }); remaining = remaining.slice(1); }
      } else break;
    }
    // any test the worker never reported (should not happen) counts as failed
    const seen = new Set(rows.map((r) => r.id));
    for (const t of tests) if (!seen.has(t.id)) rows.push({ id: t.id, passed: false, got: null, ms: 0, error: 'No result' });
    stats.runs++; stats.totalMs += performance.now() - t0; if (fatal) stats.failures++;
    return { ok: !fatal, blocked: false, error: fatal || loadError, results: rows };
  }

  async function run(code, fn, tests) {
    await acquire();
    let data;
    try { data = await runSync(code, fn, tests); } finally { release(); }
    const byId = Object.fromEntries(tests.map((t) => [t.id, t]));
    const order = Object.fromEntries(tests.map((t, i) => [t.id, i]));
    data.results.sort((a, b) => order[a.id] - order[b.id]);
    for (const r of data.results) { const t = byId[r.id]; r.public = !!t.public; r.args = t.args; r.expected = t.expected; r.tag = t.tag || ''; }
    const pub = data.results.filter((r) => r.public), hid = data.results.filter((r) => !r.public);
    data.public_total = pub.length; data.public_passed = pub.filter((r) => r.passed).length;
    data.hidden_total = hid.length; data.hidden_passed = hid.filter((r) => r.passed).length;
    return data;
  }

  QB.sandbox = {
    staticCheck, run,
    stats: () => ({ runs: stats.runs, failures: stats.failures, avg_ms: stats.runs ? Math.round(stats.totalMs / stats.runs) : 0, peak_queue: stats.peakQueue, workers: stats.workers }),
  };
})();
