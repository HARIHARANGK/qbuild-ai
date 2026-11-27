/* Candidate views: intro, workspace (AI chat + editor + results + live token meter), done. */
(function () {
  const QB = window.QB, ui = QB.ui, esc = ui.esc, W = () => QB.workflow, $ = ui.$;
  const bare = (html) => `<header class="top"><a class="brand" href="#/">QBUILD<span>-AI</span></a></header><main class="wrap">${html}</main>`;

  ui.add(/^s\/([\w-]+)$/, async (m) => {
    const token = m[1];
    let s;
    try { s = await W().refresh(token); } catch (e) { ui.app().innerHTML = ui.publicShell('<div class="card"><h2>Invite not found</h2><p class="muted">Invites only work in the browser that created them (data is stored locally).</p><p><a href="#/join">Enter another code</a></p></div>'); return; }
    const ch = W().challenge(s.challenge_id), view = W().candidateChallenge(ch);
    if (s.status === 'invited') return intro(s, view);
    if (s.status === 'submitted') return done(s, view);
    return workspace(s, view);
  });

  // ------------------------------------------------------------------ intro
  function intro(s, ch) {
    ui.app().innerHTML = bare(`<div class="card" style="max-width:820px;margin:1.5rem auto"><h1>${esc(ch.title)} ${ui.chip(ch.difficulty)}</h1><p class="muted">Welcome, <b>${esc(s.candidate_name)}</b>.</p>
      <div class="grid g3" style="margin:1rem 0"><div class="card kpi"><div class="v">${s.time_limit_min} min</div><div class="l">time limit</div></div><div class="card kpi"><div class="v">${ui.num(s.token_budget)}</div><div class="l">AI token budget</div></div>
        <div class="card kpi"><div class="v">3</div><div class="l">stages: generate &rarr; debug &rarr; submit</div></div></div>
      <h3>How it works</h3><ol><li><b>Generate:</b> prompt the AI assistant to write the solution. Run tests and refine your prompt until every public test passes. Hidden tests are scored too.</li>
        <li><b>Debug:</b> once public tests pass, press <i>Lock &amp; continue</i>. The platform injects a bug into your code. Find it (with the AI or by hand) and fix it.</li>
        <li><b>Submit</b> when finished. The session auto-submits when time runs out; your work is autosaved.</li></ol>
      <h3>Scoring (100)</h3><p>Prompt Quality 40 &middot; Prompt Improvement 10 &middot; Test Cases 30 &middot; Debug Test Cases 20.</p>
      <h3>Token budget</h3><p>Every AI request spends tokens (what you send + the reply). A live meter shows your budget, trend and warnings. Concise, specific prompts score better and cost less &mdash; you don&rsquo;t need to repeat earlier instructions or paste code that is attached automatically.</p>
      <p class="small muted">Integrity: pasting into the editor and leaving this tab are logged for the evaluator. Code runs in an isolated Web Worker with a restricted set of allowed identifiers.</p>
      <button class="btn primary" id="start" style="margin-top:1rem">Start session &mdash; timer begins</button></div>`);
    $('start').onclick = () => { W().startSession(s.token); ui.route(); };
  }

  // ------------------------------------------------------------------ done
  function done(s, ch) {
    const mt = W().sessionMetrics(s, W().callsOf(s.id), QB.settings.get());
    ui.app().innerHTML = bare(`<div class="card" style="max-width:760px;margin:2rem auto"><h1>Submission received</h1>
      <p>Thank you, <b>${esc(s.candidate_name)}</b>. Your <b>${esc(ch.title)}</b> session was submitted${s.end_reason === 'time_expired' ? ' automatically when the timer ended' : ''}. An evaluator will review it.</p>
      <h3 style="margin-top:1rem">Your AI usage</h3><div class="grid g4"><div class="card kpi"><div class="v">${ui.num(mt.used)}</div><div class="l">tokens used of ${ui.num(mt.budget)}</div></div>
      <div class="card kpi"><div class="v">${mt.calls}</div><div class="l">AI requests</div></div><div class="card kpi"><div class="v">${mt.saved_pct}%</div><div class="l">saved by context optimizer</div></div>
      <div class="card kpi"><div class="v" style="font-size:1.2rem">${esc(mt.quadrant)}</div><div class="l">usage profile</div></div></div>
      <div class="bar ${ui.barCls(mt.pct)}" style="margin-top:1rem"><i style="width:${Math.min(100, mt.pct)}%"></i></div></div>`);
  }

  // ------------------------------------------------------------------ workspace
  async function workspace(s0, ch) {
    const token = s0.token, FN = ch.function_name;
    let state = await W().clientState(token), dirty = false, busy = false, hintTimer = null;
    const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
    const fmt = (n) => Number(n).toLocaleString();

    ui.app().innerHTML = `
      <div class="ws-bar"><a class="brand" href="#/" style="color:#fff;font-weight:700">QBUILD<span style="color:#7fb5ff">-AI</span></a><span class="t">${esc(ch.title)}</span>
        <div class="steps" id="steps"><span class="step" data-p="generate">1 Generate</span><span class="step" data-p="debug">2 Debug</span><span class="step" data-p="done">3 Submit</span></div><span class="sp"></span>
        <span class="small" id="save-state"><span class="status-dot"></span>Autosaved</span><span class="chip violet" id="prov"></span><span class="timer" id="timer">--:--</span><button class="btn sm good" id="btn-submit">Submit</button></div>
      <div class="ws" id="ws">
        <section class="col"><div class="card"><h3>${esc(ch.title)} ${ui.chip(ch.difficulty)}</h3><p><span class="sig mono">${esc(ch.signature)}</span></p><div class="statement">${esc(ch.statement)}</div></div>
          <div class="card"><h4>Public tests (${ch.public_tests.length}) &middot; ${ch.hidden_count} hidden</h4><div class="tests-mini">${ch.public_tests.map((t) => `<div>${esc(FN)}(${t.args.map((a) => esc(JSON.stringify(a))).join(', ')}) &rarr; ${esc(JSON.stringify(t.expected))}</div>`).join('')}</div></div>
          <div class="card" id="meter-card"><div class="meter-top"><h4 style="margin:0">Token budget</h4><span class="chip" id="m-level">ok</span></div>
            <div class="meter-top" style="margin-top:.4rem"><span class="big" id="m-remaining">0</span><span class="muted small">tokens left of <b id="m-budget">0</b></span></div>
            <div class="bar meter-bar ok" id="m-bar"><i style="width:0%"></i></div><div class="spread small muted"><span><b id="m-used">0</b> used (<span id="m-pct">0</span>%)</span><span id="m-calls"></span></div>
            <div style="margin-top:.6rem"><h4 style="margin-bottom:.1rem">Usage per request</h4><div id="m-spark"></div></div><div class="small muted" id="m-saved" style="margin-top:.3rem"></div><div class="alerts" id="m-alerts"></div></div></section>
        <section class="col"><div class="card"><div class="spread"><h3 style="margin:0">AI assistant</h3><span class="small muted" id="phase-hint"></span></div><div class="chat" id="chat"></div>
          <div class="live"><span class="small">Draft &asymp; <b id="est">0</b> tokens <span class="muted" id="est-pct"></span></span><span class="small muted">Ctrl+Enter to send</span></div>
          <textarea id="prompt" rows="5" placeholder="Describe what you need. Be specific about inputs, outputs and tricky cases - concisely."></textarea><div id="hint-box"></div>
          <div class="row" style="margin-top:.6rem"><button class="btn primary" id="btn-send">Send to AI</button><span class="small muted" id="send-note"></span></div></div></section>
        <section class="col"><div class="card"><div id="phase-banner"></div>
          <div class="tabs"><div class="tab on" data-tab="code">Code</div><div class="tab" data-tab="results">Test results <span class="chip" id="res-chip">-</span></div><div class="tab" data-tab="history">Revisions</div></div>
          <div class="pane on" id="pane-code"><textarea class="code" id="editor" spellcheck="false" placeholder="Generated code appears here. You may also edit it by hand."></textarea></div>
          <div class="pane" id="pane-results"><div id="results"><p class="muted">Run the tests to see results.</p></div></div><div class="pane" id="pane-history"><div id="revs"></div></div>
          <div class="row" style="margin-top:.7rem"><button class="btn primary" id="btn-run">&#9654; Run tests</button><button class="btn warn" id="btn-lock" style="display:none">Lock solution &amp; continue to debug &rarr;</button></div></div></section></div>`;
    const editor = $('editor'); editor.value = W().sessionById(s0.id).draft_code || '';
    try { $('prov').textContent = QB.providers.getProvider(QB.settings.get()).label; } catch (e) { $('prov').textContent = 'AI unavailable'; }

    // ---------------- meter
    function renderMeter(m) {
      $('m-remaining').textContent = fmt(m.remaining); $('m-budget').textContent = fmt(m.budget); $('m-used').textContent = fmt(m.used); $('m-pct').textContent = m.pct;
      $('m-calls').textContent = m.calls ? `${m.calls} request${m.calls > 1 ? 's' : ''} · avg ${Math.round(m.avg_per_call)}` : '';
      const bar = $('m-bar'); bar.className = 'bar meter-bar ' + m.level; bar.firstElementChild.style.width = Math.min(100, m.pct) + '%';
      const lv = $('m-level'); lv.textContent = { ok: 'on track', warn: 'watch usage', danger: 'almost out', exhausted: 'exhausted' }[m.level]; lv.className = 'chip ' + (m.level === 'ok' ? 'ok' : m.level === 'warn' ? 'warn' : 'danger');
      $('m-spark').innerHTML = m.trend.length ? QB.charts.sparkline(m.trend, 300, 56, m.budget) : '<span class="small muted">No requests yet.</span>';
      $('m-saved').textContent = m.saved ? `Context optimizer has saved you ~${fmt(m.saved)} tokens so far.` : '';
      const al = $('m-alerts'); al.innerHTML = ''; m.warnings.forEach((w) => al.appendChild(el('div', w.level, w.text))); m.tips.forEach((t) => al.appendChild(el('div', 'tip', '💡 ' + t)));
      const ex = m.level === 'exhausted'; $('btn-send').disabled = ex || busy; $('prompt').disabled = ex; $('send-note').textContent = ex ? 'Budget exhausted - you can still edit and run tests.' : '';
    }
    // ---------------- chat
    function renderChat(calls) {
      const chat = $('chat'); chat.innerHTML = '';
      if (!calls.length) chat.appendChild(el('div', 'msg ai', 'Hi! Tell me what to build. I only know what you tell me - and every token counts toward your budget.'));
      calls.forEach((c) => {
        const me = el('div', 'msg me', c.prompt), meta = el('div', 'meta'); meta.appendChild(el('span', 'chip', `${c.tokens_raw} tok typed`));
        if (c.saved > 0) meta.appendChild(el('span', 'chip violet', `-${c.saved} saved`));
        (c.techniques || []).slice(0, 3).forEach((t) => { const x = el('span', 'chip', t.label.split(' ').slice(0, 3).join(' ') + ' −' + t.saved); x.title = t.label; meta.appendChild(x); });
        me.appendChild(meta); chat.appendChild(me);
        const ai = el('div', 'msg ai'), prose = c.response.replace(/```[\s\S]*?```/g, '').trim();
        if (c.code) { ai.appendChild(el('div', null, prose || 'Code generated.')); const d = document.createElement('details'); d.appendChild(el('summary', 'small', 'View generated code')); d.appendChild(el('pre', null, c.code)); ai.appendChild(d); }
        else ai.appendChild(el('div', null, prose || c.response));
        const m2 = el('div', 'meta'); m2.appendChild(el('span', 'chip info', `${c.tokens_in + c.tokens_out} tok (in ${c.tokens_in} / out ${c.tokens_out})`));
        if (c.flags && c.flags.high_consumption) m2.appendChild(el('span', 'chip danger', 'high consumption'));
        if (c.pass_after != null) m2.appendChild(el('span', 'chip ' + (c.pass_after === 1 ? 'ok' : 'warn'), `${Math.round(c.pass_after * 100)}% tests pass`));
        ai.appendChild(m2); chat.appendChild(ai);
      });
      chat.scrollTop = chat.scrollHeight;
    }
    // ---------------- results
    function renderRun(run) {
      const box = $('results'); box.innerHTML = '';
      if (!run) { box.appendChild(el('p', 'muted', 'Run the tests to see results.')); $('res-chip').textContent = '-'; return; }
      $('res-chip').textContent = `${run.public_passed}/${run.public_total}`; $('res-chip').className = 'chip ' + (run.all_public ? 'ok' : 'warn');
      const head = el('div', 'row'); head.style.marginBottom = '.5rem';
      head.appendChild(el('span', 'chip ' + (run.all_public ? 'ok' : 'warn'), `Public ${run.public_passed}/${run.public_total}`)); head.appendChild(el('span', 'chip ' + (run.hidden_passed === run.hidden_total ? 'ok' : 'info'), `Hidden ${run.hidden_passed}/${run.hidden_total}`));
      box.appendChild(head);
      if (run.error) box.appendChild(el('div', 'errbox', run.error));
      run.public.forEach((t) => {
        const row = el('div', 'result-row ' + (t.passed ? 'pass' : 'fail')); row.appendChild(el('span', 'st', t.passed ? '✓' : '✗'));
        const body = el('div'); body.appendChild(el('div', null, `${FN}(${t.args.map((a) => JSON.stringify(a)).join(', ')})`));
        if (!t.passed) body.appendChild(el('div', 'muted', `expected ${JSON.stringify(t.expected)} · got ${t.error ? t.error : t.got}`));
        row.appendChild(body); box.appendChild(row);
      });
      box.appendChild(el('p', 'small muted', `Hidden tests report counts only. ${run.hidden_total - run.hidden_passed} hidden test(s) failing.`));
    }
    function renderPhase() {
      document.querySelectorAll('#steps .step').forEach((st) => { const order = ['generate', 'debug', 'done'], me = order.indexOf(st.dataset.p), cur = order.indexOf(state.phase); st.className = 'step' + (me < cur ? ' done' : me === cur ? ' on' : ''); });
      const b = $('phase-banner'); b.innerHTML = '';
      if (state.phase === 'debug') { const d = el('div', 'banner bug'); d.innerHTML = '<b>Debug stage.</b> The platform injected a bug into your accepted solution. Use the failing tests as clues - ask the AI precisely, or fix the code by hand, then Run tests and Submit.'; b.appendChild(d); $('phase-hint').textContent = 'Debug: describe the wrong behaviour'; }
      else if (state.can_lock) { const d = el('div', 'banner good'); d.innerHTML = '<b>All public tests pass.</b> Lock your solution to continue to the debug stage.'; b.appendChild(d); $('phase-hint').textContent = 'Generate stage'; }
      else $('phase-hint').textContent = 'Generate stage';
      $('btn-lock').style.display = state.can_lock ? '' : 'none';
    }
    function renderRevs(revs) {
      const box = $('revs'); box.innerHTML = ''; if (!revs.length) { box.appendChild(el('p', 'muted', 'No revisions yet.')); return; }
      revs.forEach((r) => {
        const row = el('div', 'rev'); row.appendChild(el('span', 'chip ' + (r.source === 'ai' ? 'violet' : r.source === 'bug' ? 'danger' : ''), r.source));
        row.appendChild(el('span', null, `${new Date(r.ts * 1000).toLocaleTimeString()} · ${r.size} chars${r.note ? ' · ' + r.note : ''}`));
        const b = el('button', 'btn sm', 'Load'); b.style.marginLeft = 'auto';
        b.onclick = () => { if (!confirm('Replace the editor with this revision?')) return; editor.value = QB.db.get('revisions', r.id).code; dirty = true; setSave(true); };
        row.appendChild(b); box.appendChild(row);
      });
    }
    function applyState(st) { state = st; renderMeter(st.meter); renderChat(st.calls); renderPhase(); renderRevs(st.revisions); if (st.last_run) renderRun(st.last_run); if (st.status !== 'active') ui.route(); }
    const notice = (msg, level) => { const d = el('div', level || 'warn', msg); $('m-alerts').prepend(d); setTimeout(() => d.remove(), 9000); };
    const setSave = (d) => { $('save-state').innerHTML = `<span class="status-dot ${d ? 'busy' : ''}"></span>${d ? 'Saving…' : 'Autosaved'}`; };

    // ---------------- actions
    async function send() {
      const txt = $('prompt').value.trim(); if (!txt || busy) return;
      busy = true; $('btn-send').disabled = true; $('btn-send').textContent = 'Thinking…';
      try {
        const j = await W().aiRequest(token, txt);
        $('prompt').value = ''; $('hint-box').innerHTML = ''; $('est').textContent = '0'; $('est-pct').textContent = '';
        if (j.code) { editor.value = j.code; dirty = false; setSave(false); }
        applyState(j.state); if (j.run) renderRun(j.run);
      } catch (e) { notice(e.message, 'danger'); if (e.extra && e.extra.needed) notice('Tip: shorten the prompt or remove repeated text.', 'tip'); if (e.code === 'closed') ui.route(); }
      busy = false; if (document.body.contains($('btn-send'))) { $('btn-send').textContent = 'Send to AI'; renderMeter(state.meter); }
    }
    async function run() {
      $('btn-run').disabled = true;
      try { const j = await W().runCode(token, editor.value); dirty = false; setSave(false); applyState(j.state); renderRun(j.run); document.querySelector('[data-tab=results]').click(); } catch (e) { notice(e.message, 'danger'); }
      if ($('btn-run')) $('btn-run').disabled = false;
    }
    async function lock() {
      if (!confirm('Lock this solution and continue? A bug will be injected into your code.')) return;
      try { const j = await W().lockPhase(token); editor.value = j.code; applyState(j.state); renderRun(j.run); document.querySelector('[data-tab=results]').click(); }
      catch (e) { notice(e.message, 'danger'); if (e.extra && e.extra.run) renderRun(e.extra.run); }
    }
    async function submit() {
      if (!confirm('Submit now? You cannot make further changes.')) return;
      try { if (dirty) await W().autosave(token, editor.value); await W().submit(token); ui.route(); } catch (e) { notice(e.message, 'danger'); }
    }

    // ---------------- live estimate + hints
    $('prompt').addEventListener('input', () => {
      const t = $('prompt').value, n = QB.tokens.estimateTokens(t), rem = state.meter.remaining;
      $('est').textContent = n; $('est-pct').textContent = rem ? `(${((n / rem) * 100).toFixed(0)}% of remaining budget)` : '';
      clearTimeout(hintTimer);
      hintTimer = setTimeout(async () => {
        if (!t.trim()) { $('hint-box').innerHTML = ''; return; }
        try {
          const h = await W().hintsFor(token, t), box = $('hint-box'); if (!box) return; box.innerHTML = '';
          h.hints.forEach((x) => box.appendChild(el('div', 'hintline ' + x.level, x.text)));
          if (h.compressed) {
            const c = el('div', 'hintline tip'); c.appendChild(el('span', null, `Compressed (~${h.compressed_tokens} tok, was ${h.est_tokens}): “${h.compressed.length > 150 ? h.compressed.slice(0, 150) + '…' : h.compressed}” `));
            const b = el('button', 'btn sm', 'Use it'); b.onclick = () => { $('prompt').value = h.compressed; $('prompt').dispatchEvent(new Event('input')); }; c.appendChild(b); box.appendChild(c);
          }
        } catch (e) { /* hints are best-effort */ }
      }, 450);
    });
    $('prompt').addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); send(); } });

    // ---------------- editor: autosave + integrity
    const ev = (kind, len) => { try { W().clientEvent(W().sessionById(s0.id), kind, len); } catch (e) { /* ignore */ } };
    editor.addEventListener('input', () => { dirty = true; setSave(true); });
    editor.addEventListener('keydown', (e) => { if (e.key === 'Tab') { e.preventDefault(); const p = editor.selectionStart; editor.value = editor.value.slice(0, p) + '  ' + editor.value.slice(editor.selectionEnd); editor.selectionStart = editor.selectionEnd = p + 2; dirty = true; } });
    editor.addEventListener('paste', (e) => ev('paste', ((e.clipboardData || window.clipboardData).getData('text') || '').length));
    const autosave = setInterval(async () => { if (dirty && state.status === 'active') { try { await W().autosave(token, editor.value); dirty = false; setSave(false); } catch (e) { /* retry */ } } }, 3000);
    const onVis = () => ev(document.hidden ? 'visibility_hidden' : 'visibility_visible'), onBlur = () => ev('blur'), onFocus = () => ev('focus');
    document.addEventListener('visibilitychange', onVis); window.addEventListener('blur', onBlur); window.addEventListener('focus', onFocus);

    // ---------------- tabs / buttons / timer
    document.querySelectorAll('.tab').forEach((t) => (t.onclick = () => { document.querySelectorAll('.tab').forEach((x) => x.classList.toggle('on', x === t)); document.querySelectorAll('.pane').forEach((p) => p.classList.toggle('on', p.id === 'pane-' + t.dataset.tab)); }));
    $('btn-send').onclick = send; $('btn-run').onclick = run; $('btn-lock').onclick = lock; $('btn-submit').onclick = submit;
    const tick = async () => {
      const rem = Math.max(0, Math.floor(state.deadline - QB.clock.now())), t = $('timer'); if (!t) return;
      t.textContent = `${String(Math.floor(rem / 60)).padStart(2, '0')}:${String(rem % 60).padStart(2, '0')}`; t.classList.toggle('low', rem < 300);
      if (rem === 0) { clearInterval(iv); await W().refresh(token); ui.route(); }
    };
    const iv = setInterval(tick, 1000); tick();
    ui.onCleanup(() => { clearInterval(iv); clearInterval(autosave); clearTimeout(hintTimer); document.removeEventListener('visibilitychange', onVis); window.removeEventListener('blur', onBlur); window.removeEventListener('focus', onFocus);
      if (dirty) { try { W().sessionById(s0.id).draft_code = editor.value; QB.db.save(); } catch (e) { /* ignore */ } } });
    applyState(state);
  }
})();
