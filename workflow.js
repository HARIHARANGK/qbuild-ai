/* Data layer (localStorage) + assessment workflow:
   invite -> start -> (prompt <-> run)* -> lock + bug injection -> (prompt/edit <-> run)* -> submit.
   All business rules live here so the UI, the seeder and the test page share them. */
(function () {
  const QB = (window.QB = window.QB || {});
  const KEY = 'qbuild_ai_db_v1', SKEY = 'qbuild_ai_settings_v1';
  const TABLES = ['challenges', 'sessions', 'calls', 'runs', 'revisions', 'events'];
  const CLIENT_EVENTS = new Set(['paste', 'blur', 'focus', 'visibility_hidden', 'visibility_visible', 'copy', 'fullscreen_exit']);

  // ------------------------------------------------------------------ clock (virtual mode for seeding)
  let virtual = null;
  QB.clock = { now: () => (virtual !== null ? virtual : Date.now() / 1000), setVirtual: (t) => { virtual = t; }, advance: (s) => { if (virtual !== null) virtual += s; }, clear: () => { virtual = null; } };

  // ------------------------------------------------------------------ settings
  QB.settings = {
    defaults: { provider: 'auto', geminiKey: '', geminiModel: 'gemini-2.0-flash', priceIn: 0.0003, priceOut: 0.0025, maxPromptChars: 4000, adminPassword: 'admin123', evaluatorPassword: 'review123' },
    get() { try { return { ...this.defaults, ...(JSON.parse(localStorage.getItem(SKEY)) || {}) }; } catch (e) { return { ...this.defaults }; } },
    set(patch) { localStorage.setItem(SKEY, JSON.stringify({ ...this.get(), ...patch })); },
  };

  // ------------------------------------------------------------------ db
  const db = (QB.db = {
    data: null, _t: null, persist: true,
    load() {
      try { this.data = JSON.parse(localStorage.getItem(KEY)); } catch (e) { this.data = null; }
      if (!this.data || !this.data.seq) this.reset(false);
    },
    reset(save = true) { this.data = { seq: {} }; for (const t of TABLES) { this.data[t] = []; this.data.seq[t] = 0; } if (save) this.save(); },
    save() { clearTimeout(this._t); this._t = setTimeout(() => this.flush(), 30); },
    flush() { clearTimeout(this._t); if (!this.persist) return; try { localStorage.setItem(KEY, JSON.stringify(this.data)); } catch (e) { console.warn('Storage full or unavailable', e); } },
    insert(table, row) { row.id = ++this.data.seq[table]; this.data[table].push(row); this.save(); return row; },
    update(table, id, patch) { const r = this.data[table].find((x) => x.id === id); Object.assign(r, patch); this.save(); return r; },
    get(table, id) { return this.data[table].find((x) => x.id === id) || null; },
    where(table, fn) { return this.data[table].filter(fn); },
  });
  window.addEventListener('beforeunload', () => db.flush());

  class WorkflowError extends Error { constructor(code, message, extra) { super(message); this.code = code; this.extra = extra || {}; } }

  // ------------------------------------------------------------------ loaders / helpers
  const T = () => QB.tokens;
  const challenge = (id) => { const c = db.get('challenges', id); if (!c) throw new WorkflowError('not_found', 'Challenge not found'); return c; };
  const sessionByToken = (tok) => { const s = db.data.sessions.find((x) => x.token === tok); if (!s) throw new WorkflowError('not_found', 'Session not found'); return s; };
  const sessionById = (id) => { const s = db.get('sessions', id); if (!s) throw new WorkflowError('not_found', 'Session not found'); return s; };
  const callsOf = (sid) => db.where('calls', (c) => c.session_id === sid);
  const runsOf = (sid) => db.where('runs', (r) => r.session_id === sid);
  const eventsOf = (sid) => db.where('events', (e) => e.session_id === sid);
  const revisionsOf = (sid) => db.where('revisions', (r) => r.session_id === sid);
  const logEvent = (sid, kind, payload) => db.insert('events', { session_id: sid, ts: QB.clock.now(), kind, payload: payload || {} });
  function hashOf(s) { let h = 5381; for (let i = 0; i < (s || '').length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return String(h); }
  function addRevision(sess, source, code, note) {
    const revs = revisionsOf(sess.id), last = revs[revs.length - 1];
    if (last && last.code === code) return null;
    return db.insert('revisions', { session_id: sess.id, ts: QB.clock.now(), source, phase: sess.phase, code, note: note || '' });
  }
  const randToken = () => Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => 'abcdefghijkmnpqrstuvwxyz23456789'[b % 32]).join('');

  // ------------------------------------------------------------------ lifecycle
  function createInvite(challengeId, name, o) {
    o = o || {};
    const ch = challenge(challengeId);
    return db.insert('sessions', { token: randToken(), challenge_id: challengeId, candidate_name: name.trim(), candidate_email: o.email || '', language: 'javascript',
      status: 'invited', phase: 'generate', created_at: QB.clock.now(), started_at: null, deadline: null, ended_at: null, end_reason: null,
      draft_code: '', locked_code: null, bug_info: null, token_budget: parseInt(o.tokenBudget || ch.token_budget, 10),
      time_limit_min: parseInt(o.timeLimitMin || ch.time_limit_min, 10), synthetic: !!o.synthetic, scores: null, total: null, review: null });
  }
  function startSession(token) {
    const s = sessionByToken(token);
    if (s.status !== 'invited') return s;
    const t = QB.clock.now();
    db.update('sessions', s.id, { status: 'active', started_at: t, deadline: t + s.time_limit_min * 60 });
    logEvent(s.id, 'started', {});
    return s;
  }
  async function refresh(token) {
    const s = sessionByToken(token);
    if (s.status === 'active' && QB.clock.now() > s.deadline) {
      const ch = challenge(s.challenge_id);
      if ((s.draft_code || '').trim()) await runAndStore(s, ch, s.draft_code, 'expiry');
      finalize(s.id, 'time_expired');
    }
    return sessionByToken(token);
  }
  async function active(token) {
    const s = await refresh(token);
    if (s.status === 'invited') throw new WorkflowError('not_started', 'Start the session first');
    if (s.status !== 'active') throw new WorkflowError('closed', 'This session is closed');
    return [s, challenge(s.challenge_id)];
  }

  // ------------------------------------------------------------------ test runs
  async function runAndStore(sess, ch, code, trigger) {
    const res = await QB.sandbox.run(code, ch.function_name, ch.tests);
    const fresh = sessionById(sess.id);
    const row = db.insert('runs', { session_id: sess.id, ts: QB.clock.now(), phase: fresh.phase, trigger, public_passed: res.public_passed, public_total: res.public_total,
      hidden_passed: res.hidden_passed, hidden_total: res.hidden_total, results: res.results, code_hash: hashOf(code), error: res.error || null });
    if (res.blocked) logEvent(sess.id, 'blocked_code', { reason: res.error });
    return row;
  }
  function clientRun(run) {
    if (!run) return null;
    return { id: run.id, trigger: run.trigger, public: run.results.filter((r) => r.public).map((r) => ({ id: r.id, args: r.args, expected: r.expected, passed: r.passed, got: r.got, error: r.error })),
      public_passed: run.public_passed, public_total: run.public_total, hidden_passed: run.hidden_passed, hidden_total: run.hidden_total,
      all_public: run.public_passed === run.public_total, error: run.error || null };
  }
  async function runCode(token, code) {
    const [s, ch] = await active(token);
    code = (code || '').slice(0, 20000);
    db.update('sessions', s.id, { draft_code: code, last_autosave: QB.clock.now() });
    const revs = revisionsOf(s.id), last = revs[revs.length - 1];
    addRevision(s, 'manual', code, last && last.source !== 'manual' ? 'edited by candidate' : '');
    const run = await runAndStore(s, ch, code, 'manual');
    logEvent(s.id, 'run', { public: `${run.public_passed}/${run.public_total}`, hidden: `${run.hidden_passed}/${run.hidden_total}` });
    return { run: clientRun(run), state: await clientState(token) };
  }
  async function autosave(token, code) {
    const [s] = await active(token);
    code = (code || '').slice(0, 20000);
    const t = QB.clock.now();
    db.update('sessions', s.id, { draft_code: code, last_autosave: t });
    const revs = revisionsOf(s.id), last = revs[revs.length - 1];
    if (last && last.code !== code && t - last.ts >= 30) addRevision(s, 'autosave', code);
    return { saved_at: t };
  }

  // ------------------------------------------------------------------ AI requests
  function failingLiterals(pub) { const l = []; for (const r of pub) if (!r.passed) for (const a of r.args || []) l.push(String(a), JSON.stringify(a)); return l; }

  async function aiRequest(token, prompt) {
    const [s, ch] = await active(token), settings = QB.settings.get();
    prompt = (prompt || '').trim();
    if (!prompt) throw new WorkflowError('empty_prompt', 'Write a prompt first');
    if (prompt.length > settings.maxPromptChars) throw new WorkflowError('too_long', `Prompt is longer than ${settings.maxPromptChars} characters - trim it`);
    const calls = callsOf(s.id), m = T().meter(s.token_budget, calls);
    if (m.remaining <= 0) throw new WorkflowError('budget_exhausted', 'Token budget exhausted. You can still edit and run tests.');
    const code = s.draft_code || '', runs = runsOf(s.id), lastRun = runs[runs.length - 1];
    const pub = lastRun && lastRun.code_hash === hashOf(code) ? lastRun.results.filter((r) => r.public) : [];
    const ctx = T().buildContext({ functionName: ch.function_name, prevCalls: calls, userPrompt: prompt, code, lastPublicResults: pub, phase: s.phase, budgetRemaining: m.remaining });
    if (ctx.tokens_sent + 40 > m.remaining) throw new WorkflowError('insufficient_budget', `This request needs ~${ctx.tokens_sent} tokens but only ${m.remaining} remain. Shorten your prompt.`, { needed: ctx.tokens_sent, remaining: m.remaining });

    const bug = s.bug_info || {};
    const pctx = { system: ctx.system, sent_text: ctx.sent_text, phase: s.phase, code, user_prompt: ctx.cleaned_prompt, requirements_text: `${ctx.summary} ${ctx.cleaned_prompt}`,
      function_name: ch.function_name, mock_key: ch.mock_key, quality_spec: ch.quality_spec, reference_solution: ch.reference_solution, bug_info: bug, locked_code: s.locked_code,
      fix_signals: (ch.bug_spec || {}).fix_signals || [], failing_literals: failingLiterals(pub), max_output_tokens: Math.max(64, Math.min(700, m.remaining - ctx.tokens_sent)) };

    const t0 = performance.now();
    let result;
    try { result = await QB.providers.getProvider(settings).generate(pctx); }
    catch (e1) {
      if (!(e1 instanceof QB.providers.ProviderError)) throw e1;
      logEvent(s.id, 'provider_error', { error: String(e1.message).slice(0, 200) });
      try { result = await QB.providers.getProvider(settings).generate(pctx); }
      catch (e2) { logEvent(s.id, 'provider_fallback', { error: String(e2.message).slice(0, 200) }); result = await QB.providers.MockProvider.generate(pctx); result.provider = 'offline-sim (fallback)'; }
    }
    const latency = Math.round(performance.now() - t0);
    const tIn = result.tokensIn || ctx.tokens_sent, tOut = result.tokensOut || T().estimateTokens(result.text), text = result.text, newCode = QB.providers.extractCode(text);

    let quality = null;
    if (s.phase === 'generate') {
      const q = QB.scoring.scorePromptQuality([...calls.filter((c) => c.phase === 'generate').map((c) => c.user_prompt), prompt], ch, s.token_budget, ch.rubric.prompt_quality.criteria, false);
      quality = { core_fraction: q.core_fraction };
    }
    const cost = tIn + tOut, prior = calls.map(T().callCost), priorAvg = prior.length ? prior.reduce((a, b) => a + b, 0) / prior.length : 0;
    const flags = { high_consumption: cost > 0.25 * s.token_budget || (priorAvg > 0 && cost > 2 * priorAvg && cost > 150), removed_sentences: ctx.removed_sentences, elided_code: ctx.elided_code };
    const call = db.insert('calls', { session_id: s.id, ts: QB.clock.now(), phase: s.phase, user_prompt: prompt, sent_prompt: ctx.sent_text, response_text: text, code: newCode,
      tokens_in_raw: ctx.tokens_raw, tokens_in_sent: tIn, tokens_out: tOut, tokens_naive: ctx.tokens_naive, techniques: ctx.techniques, provider: result.provider, latency_ms: latency, quality, pass_after: null, flags });
    logEvent(s.id, 'ai_call', { call: call.id, tokens: cost });

    let runView = null;
    if (newCode) {
      db.update('sessions', s.id, { draft_code: newCode });
      addRevision(s, 'ai', newCode, `AI reply #${calls.length + 1}`);
      const run = await runAndStore(s, ch, newCode, 'ai'), total = run.public_total + run.hidden_total;
      flags.public_green = run.public_passed === run.public_total;
      db.update('calls', call.id, { pass_after: total ? (run.public_passed + run.hidden_passed) / total : 0, flags });
      runView = clientRun(run);
    }
    const state = await clientState(token);
    return { call: state.calls.find((c) => c.id === call.id), run: runView, code: newCode, state };
  }

  async function hintsFor(token, draft) {
    const s = await refresh(token), calls = callsOf(s.id), m = T().meter(s.token_budget, calls);
    return T().promptHints(draft, { prevPrompts: calls.map((c) => c.user_prompt), code: s.draft_code || '', remaining: m.remaining, budget: s.token_budget });
  }

  // ------------------------------------------------------------------ phases
  async function lockPhase(token) {
    const [s, ch] = await active(token);
    if (s.phase !== 'generate') throw new WorkflowError('wrong_phase', 'Already in the debug phase');
    const code = s.draft_code || '', run = await runAndStore(s, ch, code, 'lock');
    if (run.public_passed !== run.public_total) throw new WorkflowError('public_tests_failing', 'All public tests must pass before you can continue.', { run: clientRun(run) });
    const bug = await QB.scoring.injectBug(code, ch.bug_spec, (c) => QB.sandbox.run(c, ch.function_name, ch.tests));
    const info = { rule_id: bug.rule_id, description: bug.description, fallback: bug.fallback, find: bug.find, replace: bug.replace, revealed_by: bug.revealed_by, attempts: bug.attempts };
    db.update('sessions', s.id, { locked_code: code, draft_code: bug.code, phase: 'debug', bug_info: info });
    addRevision(sessionById(s.id), 'bug', bug.code, 'bug injected by platform');
    logEvent(s.id, 'bug_injected', { rule: bug.rule_id, fallback: bug.fallback });
    const brun = await runAndStore(s, ch, bug.code, 'bug');
    return { run: clientRun(brun), code: bug.code, state: await clientState(token) };
  }
  async function submit(token) {
    const [s, ch] = await active(token);
    if ((s.draft_code || '').trim()) await runAndStore(s, ch, s.draft_code, 'final');
    finalize(s.id, s.phase === 'debug' ? 'submitted' : 'submitted_before_debug');
    return clientState(token);
  }
  function finalize(sid, reason) {
    const s = sessionById(sid);
    if (s.status === 'submitted') return s;
    const ch = challenge(s.challenge_id), scores = QB.scoring.computeScores(ch, s, callsOf(sid), runsOf(sid));
    db.update('sessions', sid, { status: 'submitted', phase: 'done', ended_at: QB.clock.now(), end_reason: reason, scores, total: scores.total });
    logEvent(sid, 'submitted', { reason, total: scores.total });
    return sessionById(sid);
  }
  function saveReview(sid, evaluator, adjustments, notes) {
    const clean = {};
    for (const [k, v] of Object.entries(adjustments || {})) clean[k] = Math.round((parseFloat(v) || 0) * 100) / 100;
    const review = { evaluator, adjustments: clean, notes: (notes || '').slice(0, 2000), ts: QB.clock.now() };
    db.update('sessions', sid, { review });
    logEvent(sid, 'review', { by: evaluator });
    return review;
  }
  function clientEvent(sess, kind, length) { if (sess.status === 'active' && CLIENT_EVENTS.has(kind)) logEvent(sess.id, kind, { length: length || 0 }); }

  // ------------------------------------------------------------------ client views
  function callView(c) {
    return { id: c.id, ts: c.ts, phase: c.phase, prompt: c.user_prompt, response: c.response_text, code: c.code, tokens_in: c.tokens_in_sent, tokens_out: c.tokens_out, tokens_raw: c.tokens_in_raw,
      tokens_naive: c.tokens_naive, saved: Math.max(0, (c.tokens_naive || 0) - (c.tokens_in_sent || 0)), techniques: c.techniques || [], flags: c.flags || {}, provider: c.provider, pass_after: c.pass_after };
  }
  async function clientState(token) {
    const s = await refresh(token), calls = callsOf(s.id), runs = runsOf(s.id), last = runs[runs.length - 1], now = QB.clock.now();
    const revs = revisionsOf(s.id).slice().reverse().slice(0, 60).map((r) => ({ id: r.id, ts: r.ts, source: r.source, phase: r.phase, note: r.note, size: r.code.length }));
    return { status: s.status, phase: s.phase, deadline: s.deadline, now, remaining_seconds: s.deadline ? Math.max(0, Math.floor(s.deadline - now)) : s.time_limit_min * 60,
      meter: T().meter(s.token_budget, calls), calls: calls.map(callView), last_run: clientRun(last), revisions: revs, bug_injected: !!s.bug_info,
      can_lock: s.phase === 'generate' && !!last && last.phase === 'generate' && last.public_passed === last.public_total && last.code_hash === hashOf(s.draft_code || '') };
  }
  const candidateChallenge = (ch) => ({ id: ch.id, title: ch.title, statement: ch.statement, signature: ch.signature, function_name: ch.function_name, difficulty: ch.difficulty,
    public_tests: ch.tests.filter((t) => t.public).map((t) => ({ id: t.id, args: t.args, expected: t.expected })), hidden_count: ch.tests.filter((t) => !t.public).length });

  // ------------------------------------------------------------------ analytics
  function sessionMetrics(sess, calls, settings) {
    const usedIn = calls.reduce((a, c) => a + (c.tokens_in_sent || 0), 0), usedOut = calls.reduce((a, c) => a + (c.tokens_out || 0), 0), used = usedIn + usedOut;
    const naive = calls.reduce((a, c) => a + (c.tokens_naive || 0) + (c.tokens_out || 0), 0);
    const saved = calls.reduce((a, c) => a + Math.max(0, (c.tokens_naive || 0) - (c.tokens_in_sent || 0)), 0);
    const budget = sess.token_budget, pct = budget ? (used / budget) * 100 : 0;
    const cost = (usedIn / 1000) * settings.priceIn + (usedOut / 1000) * settings.priceOut;
    const costNaive = ((naive - usedOut) / 1000) * settings.priceIn + (usedOut / 1000) * settings.priceOut;
    const total = sess.effective_total != null ? sess.effective_total : sess.total || 0;
    let cum = 0, green = null; const tech = {};
    for (const c of calls) { cum += T().callCost(c); if (green === null && (c.flags || {}).public_green) green = cum; for (const t of c.techniques || []) tech[t.label] = (tech[t.label] || 0) + t.saved; }
    return { used, used_in: usedIn, used_out: usedOut, budget, pct: Math.round(pct * 10) / 10, calls: calls.length, saved, naive_total: naive,
      saved_pct: naive - usedOut > 0 ? Math.round((saved / (naive - usedOut)) * 1000) / 10 : 0, cost: Math.round(cost * 1e5) / 1e5, cost_naive: Math.round(costNaive * 1e5) / 1e5,
      tokens_to_green: green, score_per_1k: used ? Math.round((total / (used / 1000)) * 10) / 10 : null,
      techniques: Object.fromEntries(Object.entries(tech).sort((a, b) => b[1] - a[1])),
      minutes: sess.started_at && sess.ended_at ? Math.round(((sess.ended_at - sess.started_at) / 60) * 10) / 10 : null,
      high_calls: calls.filter((c) => (c.flags || {}).high_consumption).length, quadrant: quadrant(total, pct) };
  }
  function quadrant(score, pct) { return score >= 70 && pct <= 60 ? 'Efficient expert' : score >= 70 ? 'Correct but costly' : pct <= 60 ? 'Under-prompted' : 'Costly & incorrect'; }
  function integritySummary(events) {
    const pastes = events.filter((e) => e.kind === 'paste'), big = pastes.filter((e) => (e.payload.length || 0) >= 400);
    let leaves = 0, away = 0, blurTs = null;
    for (const e of events) {
      if (e.kind === 'blur' || e.kind === 'visibility_hidden') { leaves++; if (blurTs === null) blurTs = e.ts; }
      else if ((e.kind === 'focus' || e.kind === 'visibility_visible') && blurTs !== null) { away += Math.max(0, e.ts - blurTs); blurTs = null; }
    }
    const blocked = events.filter((e) => e.kind === 'blocked_code'), fb = events.filter((e) => e.kind === 'provider_fallback'), flags = [];
    if (big.length) flags.push({ level: 'warn', text: `${big.length} large paste(s) into the editor (up to ${Math.max(...big.map((e) => e.payload.length || 0))} chars) - check code provenance.` });
    if (leaves >= 5 || away > 120) flags.push({ level: 'warn', text: `Left the assessment tab ${leaves} time(s), ~${Math.round(away)}s away.` });
    else if (leaves) flags.push({ level: 'info', text: `Left the tab ${leaves} time(s), ~${Math.round(away)}s away.` });
    if (blocked.length) flags.push({ level: 'warn', text: `${blocked.length} run(s) blocked by the sandbox policy (disallowed identifiers).` });
    if (fb.length) flags.push({ level: 'info', text: 'AI provider failed; the offline simulator answered (automatic recovery).' });
    if (!flags.length) flags.push({ level: 'ok', text: 'No integrity concerns detected.' });
    return { pastes: pastes.length, large_pastes: big.length, tab_leaves: leaves, away_seconds: Math.round(away), flags };
  }
  function allScorecards(challengeId) {
    const settings = QB.settings.get();
    const rows = db.where('sessions', (s) => s.status === 'submitted' && (!challengeId || s.challenge_id === challengeId)).map((s) => {
      const ch = challenge(s.challenge_id), eff = QB.scoring.applyReview(s.scores, s.review);
      const row = { ...s, challenge_title: ch.title, challenge_slug: ch.slug, effective_total: eff.total, effective_buckets: eff.buckets, adjusted: eff.adjusted };
      row.metrics = sessionMetrics(row, callsOf(s.id), settings);
      return row;
    });
    rows.sort((a, b) => b.effective_total - a.effective_total || a.metrics.used - b.metrics.used);
    rows.forEach((r, i) => (r.rank = i + 1));
    return rows;
  }

  QB.workflow = { WorkflowError, challenge, sessionByToken, sessionById, callsOf, runsOf, eventsOf, revisionsOf, createInvite, startSession, refresh, runCode, autosave, aiRequest, hintsFor,
    lockPhase, submit, finalize, saveReview, clientEvent, clientState, candidateChallenge, sessionMetrics, integritySummary, allScorecards, quadrant, hashOf, logEvent };
})();
