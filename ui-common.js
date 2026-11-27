/* Shared UI helpers, router and the public pages (landing, login, join, demo). */
(function () {
  const QB = (window.QB = window.QB || {});
  const W = () => QB.workflow;
  const ui = (QB.ui = { routes: [], cleanups: [] });

  ui.esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const esc = ui.esc;
  ui.$ = (id) => document.getElementById(id);
  ui.app = () => document.getElementById('app');
  ui.chip = (text, cls) => `<span class="chip ${cls || ''}">${esc(text)}</span>`;
  ui.fmtDt = (ts) => (ts ? new Date(ts * 1000).toLocaleString([], { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '-');
  ui.fmtClock = (ts) => (ts ? new Date(ts * 1000).toLocaleTimeString() : '-');
  ui.num = (n) => Number(n).toLocaleString();
  ui.onCleanup = (fn) => ui.cleanups.push(fn);
  ui.role = () => sessionStorage.getItem('qb_role');
  ui.go = (hash) => { if (location.hash === hash) ui.route(); else location.hash = hash; };
  ui.barCls = (pct) => (pct >= 90 ? 'danger' : pct >= 70 ? 'warn' : 'ok');

  ui.toast = (msg, type) => {
    const d = document.createElement('div');
    d.className = 'toast ' + (type || 'info'); d.textContent = msg; ui.$('toasts').appendChild(d);
    setTimeout(() => d.remove(), type === 'error' ? 8000 : 4500);
  };

  ui.busy = (msg) => {
    const o = document.createElement('div'); o.className = 'overlay';
    o.innerHTML = `<div class="box"><div class="spinner"></div><div id="busy-msg">${esc(msg)}</div></div>`; document.body.appendChild(o);
    return { set: (m) => { const e = o.querySelector('#busy-msg'); if (e) e.textContent = m; }, close: () => o.remove() };
  };

  // ------------------------------------------------------------------ shells
  ui.staffShell = (active, html, wide) => {
    const r = ui.role(), a = (k) => (active === k ? 'on' : '');
    return `<header class="top"><a class="brand" href="#/">QBUILD<span>-AI</span></a>
      <nav><a href="#/admin" class="${a('dash')}">Dashboard</a><a href="#/admin/candidates" class="${a('cands')}">Scorecards</a><a href="#/admin/analytics" class="${a('analytics')}">Token analytics</a></nav>
      <span class="who">Signed in as <b>${esc(r)}</b> &middot; <a href="#/logout" style="color:#7fb5ff">Sign out</a></span></header>
      <main class="wrap ${wide ? 'wide' : ''}">${html}</main>`;
  };
  ui.publicShell = (html, opts) => `<header class="top"><a class="brand" href="#/">QBUILD<span>-AI</span></a><nav></nav>
      ${opts && opts.bare ? '' : '<span class="who"><a href="#/join" style="color:#7fb5ff">Candidate join</a></span>'}</header><main class="wrap">${html}</main>`;

  ui.requireRole = (...roles) => {
    if (roles.includes(ui.role())) return true;
    ui.toast('Please sign in to continue.', 'error');
    location.hash = '#/login/' + roles[0] + '?next=' + encodeURIComponent(location.hash);
    return false;
  };

  // ------------------------------------------------------------------ router
  ui.route = async function () {
    ui.cleanups.forEach((f) => { try { f(); } catch (e) { /* ignore */ } }); ui.cleanups = [];
    const raw = location.hash.replace(/^#\/?/, ''), [path, qs] = raw.split('?'), seg = path.split('/').filter(Boolean), q = new URLSearchParams(qs || '');
    window.scrollTo(0, 0);
    try {
      for (const [re, handler] of ui.routes) { const m = re.exec(path); if (m) { await handler(m, q, seg); return; } }
      ui.app().innerHTML = ui.publicShell('<div class="card"><h2>Page not found</h2><p><a href="#/">Back to home</a></p></div>');
    } catch (e) {
      console.error(e);
      ui.app().innerHTML = ui.publicShell(`<div class="card"><h2>Something went wrong</h2><p class="muted">${esc(e.message)}</p><p><a href="#/">Back to home</a></p></div>`);
    }
  };
  ui.add = (re, handler) => ui.routes.push([re, handler]);

  // ------------------------------------------------------------------ public pages
  ui.add(/^$/, () => {
    const cs = QB.db.data.challenges.filter((c) => c.active);
    const prov = QB.providers.getProvider ? (() => { try { return QB.providers.getProvider(QB.settings.get()).label; } catch (e) { return 'unavailable'; } })() : '';
    ui.app().innerHTML = ui.publicShell(`
      <section class="hero"><h1>AI-Assisted Coding Assessment</h1>
        <p>Candidates prompt an AI assistant to build code, run hidden and public tests, debug a platform-injected bug and are scored on <b>prompt quality, improvement, correctness and debugging</b> &mdash; while a live token meter teaches them to spend AI budget wisely.</p>
        <p class="small" style="margin-top:.8rem">Assistant in use: <b>${esc(prov)}</b> &middot; Runs entirely in your browser (data is stored in this browser only).</p></section>
      <div class="grid g3">
        <a class="role" href="#/login/admin"><div class="ic">&#9881;</div><h3>Administrator</h3><p class="muted">Configure challenges, tests, rubric, bug rules and token budgets. Launch sessions.</p></a>
        <a class="role" href="#/login/evaluator"><div class="ic">&#9998;</div><h3>Evaluator</h3><p class="muted">Review scorecards, prompt histories, integrity logs. Adjust scores, export to Excel.</p></a>
        <a class="role" href="#/join"><div class="ic">&#128187;</div><h3>Candidate</h3><p class="muted">Enter your invite code to begin a timed, token-budgeted session.</p></a></div>
      <div class="card" style="margin-top:1.2rem"><h2>Try the candidate experience now</h2><p class="muted">Creates a private demo session (no invite needed). Pick a challenge:</p>
        <div class="row">${cs.map((c) => `<a class="btn primary" href="#/demo/${esc(c.slug)}">${esc(c.title)} <span class="chip" style="background:#fff3">${esc(c.difficulty)}</span></a>`).join('')}</div></div>`);
  });

  ui.add(/^login\/(admin|evaluator)$/, (m, q) => {
    const target = m[1], other = target === 'admin' ? 'evaluator' : 'admin';
    ui.app().innerHTML = ui.publicShell(`<div class="card" style="max-width:420px;margin:3rem auto"><h2>${target[0].toUpperCase() + target.slice(1)} sign-in</h2>
      <form id="login-form"><label for="pw">Password</label><input type="password" id="pw" autofocus required>
      <p class="hint">Demo defaults: admin <code>admin123</code>, evaluator <code>review123</code>. These checks run in your browser only &mdash; they are a demo gate, not real security.</p>
      <div class="row" style="margin-top:1rem"><button class="btn primary">Sign in</button><a href="#/login/${other}" class="small">Sign in as ${other} instead</a></div></form></div>`);
    ui.$('login-form').onsubmit = (e) => {
      e.preventDefault();
      const s = QB.settings.get(), expected = target === 'admin' ? s.adminPassword : s.evaluatorPassword;
      if (ui.$('pw').value === expected) { sessionStorage.setItem('qb_role', target); location.hash = q.get('next') ? decodeURIComponent(q.get('next')) : '#/admin'; }
      else ui.toast('Incorrect password.', 'error');
    };
  });

  ui.add(/^logout$/, () => { sessionStorage.removeItem('qb_role'); location.hash = '#/'; });

  ui.add(/^join$/, () => {
    ui.app().innerHTML = ui.publicShell(`<div class="card" style="max-width:480px;margin:3rem auto"><h2>Candidate sign-in</h2>
      <form id="join-form"><label for="code">Invite code or link</label><input type="text" id="code" placeholder="e.g. k3x9qa or the full invite link" autofocus required>
      <div style="margin-top:1rem"><button class="btn primary">Continue</button></div></form>
      <p class="hint" style="margin-top:1rem">Your administrator sent you a personal invite link. The timer starts only when you press <b>Start</b>.</p>
      <p class="hint">Note: invites work in the same browser they were created in (data lives in this browser).</p></div>`);
    ui.$('join-form').onsubmit = (e) => {
      e.preventDefault();
      const code = ui.$('code').value.trim().replace(/\/+$/, '').split('/').pop();
      if (QB.db.data.sessions.some((s) => s.token === code)) location.hash = '#/s/' + code; else ui.toast('That invite code was not found.', 'error');
    };
  });

  ui.add(/^demo\/([\w-]+)$/, (m, q) => {
    const ch = QB.db.data.challenges.find((c) => c.slug === m[1] && c.active);
    if (!ch) { location.hash = '#/'; return; }
    const s = W().createInvite(ch.id, q.get('name') || 'Demo Candidate');
    location.replace('#/s/' + s.token);
  });
})();
