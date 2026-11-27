/* In-browser test suite. Open tests/run-tests.html. Uses persist=false so it never touches real app data. */
(function () {
  const QB = window.QB, results = [];
  const GOOD = 'Write a JavaScript function isBalanced(s) returning true if all brackets in string s are correctly closed. Brackets (), [], {} must close in correct nesting order; isBalanced("([)]") returns false. Ignore other characters. Empty string is balanced.';
  const eq = (a, b, m) => { if (a !== b) throw new Error(`${m || 'assertEqual'}: expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); };
  const ok = (c, m) => { if (!c) throw new Error(m || 'assertion failed'); };
  const rejects = async (fn, code) => { try { await fn(); } catch (e) { if (code && e.code !== code) throw new Error(`expected error ${code}, got ${e.code || e.message}`); return e; } throw new Error('expected an error'); };
  const tests = [];
  const test = (name, fn) => tests.push([name, fn]);
  const fresh = () => { QB.db.persist = false; QB.db.reset(false); QB.clock.clear(); QB.seed.seedChallenges(); };
  const ch = (slug) => QB.db.data.challenges.find((c) => c.slug === slug);
  const newSession = (slug, o) => { const s = QB.workflow.createInvite(ch(slug).id, 'Test User', o); QB.workflow.startSession(s.token); return s.token; };
  const run = (c, code) => QB.sandbox.run(code, c.function_name, c.tests);

  // ---------------------------------------------------------------- challenge data
  test('reference passes; each missing requirement fails a test; bug rules observable & deterministic', async () => {
    fresh();
    for (const c of QB.CHALLENGES) {
      const ref = await run(c, c.reference_solution);
      ok(ref.results.every((r) => r.passed), c.slug + ' reference');
      const keys = c.quality_spec.groups.map((g) => g.key);
      eq(QB.providers.RENDERERS[c.mock_key](Object.fromEntries(keys.map((k) => [k, true]))), c.reference_solution, c.slug + ' template==reference');
      for (const k of keys) {
        const f = Object.fromEntries(keys.map((x) => [x, true])); f[k] = false;
        const res = await run(c, QB.providers.RENDERERS[c.mock_key](f));
        ok(res.results.some((r) => !r.passed), `${c.slug} without ${k} should fail something`);
      }
      const a = await QB.scoring.injectBug(c.reference_solution, c.bug_spec, (x) => run(c, x));
      const b = await QB.scoring.injectBug(c.reference_solution, c.bug_spec, (x) => run(c, x));
      eq(a.code, b.code, 'deterministic'); ok(!a.fallback, c.slug + ' primary rule'); 
      ok((await run(c, a.code)).results.some((r) => r.public && !r.passed), 'bug visible in a public test');
      ok((await run(c, c.bug_spec.fallback_code)).results.some((r) => !r.passed), 'fallback code is buggy');
    }
  });
  test('fallback bug used when no rule matches', async () => {
    fresh(); const c = QB.CHALLENGES[0];
    ok((await QB.scoring.injectBug('function isBalanced(s) { return true; }', c.bug_spec, (x) => run(c, x))).fallback);
  });

  // ---------------------------------------------------------------- sandbox
  const T2 = [{ id: 'a', args: [2], expected: 4, public: true }, { id: 'b', args: [3], expected: 9, public: false }];
  test('sandbox blocks dangerous code', async () => {
    for (const code of ['function f(x){ return fetch("http://x"); }', 'function f(x){ return eval("1"); }', 'function f(x){ return [].constructor.constructor("return 1")(); }',
      'function f(x){ return globalThis.localStorage; }', 'function f(x){ return (function(){}).constructor("return this")(); }', 'function f(x) { return x * x;']) {
      const r = await QB.sandbox.run(code, 'f', T2); ok(r.blocked || r.results.every((x) => !x.passed), code); ok(r.public_passed + r.hidden_passed === 0, code);
    }
  });
  test('sandbox: infinite loop is terminated, does not hang', async () => {
    const t0 = performance.now(), r = await QB.sandbox.run('function f(x){ while(true){} }', 'f', T2);
    ok(performance.now() - t0 < 9000, 'finished in time'); ok(/Timed out/.test(r.results[0].error), r.results[0].error);
  });
  test('sandbox: runtime error, strict equality, normal pass', async () => {
    ok(/Error/.test((await QB.sandbox.run('function f(x){ return null.a; }', 'f', T2)).results[0].error));
    eq((await QB.sandbox.run('function f(x){ return String(x*x); }', 'f', T2)).results[0].passed, false, 'string vs number');
    const r = await QB.sandbox.run('function f(x){ return x*x; }', 'f', T2); eq(r.public_passed + r.hidden_passed, 2);
  });
  test('sandbox: no DOM / storage access inside worker', async () => {
    const r = await QB.sandbox.run('function f(x){ return typeof document === "undefined" && typeof localStorage === "undefined" ? x*x : -1; }', 'f', T2);
    eq(r.public_passed + r.hidden_passed, 0 + 2 - (r.blocked ? 2 : 0), 'blocked by gate or isolated');
  });
  test('sandbox: 16 concurrent runs queue correctly', async () => {
    const rs = await Promise.all(Array.from({ length: 16 }, () => QB.sandbox.run('function f(x){ return x*x; }', 'f', T2)));
    ok(rs.every((r) => r.public_passed + r.hidden_passed === 2)); ok(QB.sandbox.stats().runs >= 16);
  });

  // ---------------------------------------------------------------- token engine
  test('token estimate is monotonic', () => { eq(QB.tokens.estimateTokens(''), 0); ok(QB.tokens.estimateTokens('hello') < QB.tokens.estimateTokens('hello there, how are you doing today')); });
  test('filler + repeated sentences reduce tokens; techniques reported', () => {
    const prev = [{ user_prompt: 'Write isBalanced(s) for brackets. It returns a bool.', response_text: 'x'.repeat(400) }];
    const c = QB.tokens.buildContext({ functionName: 'isBalanced', prevCalls: prev, phase: 'generate', budgetRemaining: 2000, code: 'function isBalanced(s) {\n  return true;\n}\n', lastPublicResults: [],
      userPrompt: 'Could you please write isBalanced(s) for brackets. It returns a bool. Also ignore other characters. Thanks!' });
    ok(c.removed_sentences.length > 0); ok(c.tokens_sent < c.tokens_naive); ok(!/please/i.test(c.user)); ok(/ignore other characters/i.test(c.user));
    const ids = c.techniques.map((t) => t.id); for (const id of ['system_reuse', 'rolling_summary', 'filler_stripping', 'dedupe_repeats']) ok(ids.includes(id), id);
  });
  test('pasted code is elided', () => {
    const code = 'function f(x) {\n  return x + 1;\n}\n';
    const c = QB.tokens.buildContext({ functionName: 'f', prevCalls: [{ user_prompt: 'make f', response_text: '' }], phase: 'generate', budgetRemaining: 2000, userPrompt: 'fix this:\n```js\n' + code + '```', code, lastPublicResults: [] });
    ok(c.elided_code); eq(c.sent_text.split('return x + 1').length - 1, 1);
  });
  test('meter levels and high-consumption warning', () => {
    const mk = (n) => ({ tokens_in_sent: n, tokens_out: 0, tokens_in_raw: n, tokens_naive: n, techniques: [] });
    eq(QB.tokens.meter(1000, [mk(100)]).level, 'ok'); eq(QB.tokens.meter(1000, [mk(750)]).level, 'warn'); eq(QB.tokens.meter(1000, [mk(950)]).level, 'danger'); eq(QB.tokens.meter(1000, [mk(1000)]).level, 'exhausted');
    ok(QB.tokens.meter(1000, [mk(100), mk(100), mk(400)]).warnings.some((w) => /High-consumption/.test(w.text)));
  });
  test('live hints + compression', () => {
    const h = QB.tokens.promptHints('Please could you just write the thing. '.repeat(8), { prevPrompts: [], code: '', remaining: 300, budget: 1000 });
    ok(h.hints.length > 0); ok(h.compressed_tokens < h.est_tokens);
  });

  // ---------------------------------------------------------------- workflow
  test('full flow: vague -> refine -> lock -> bug -> targeted fix -> submit -> score', async () => {
    fresh(); const tok = newSession('balanced-brackets'), W = QB.workflow;
    let r = await W.aiRequest(tok, 'write a function to check balanced brackets');
    ok(r.code); ok(!r.run.all_public, 'vague prompt must give flawed code'); ok(!r.state.can_lock);
    await rejects(() => W.lockPhase(tok), 'public_tests_failing');
    r = await W.aiRequest(tok, GOOD); ok(r.run.all_public); eq(r.run.hidden_passed, r.run.hidden_total); ok(r.state.can_lock);
    const L = await W.lockPhase(tok); ok(!L.run.all_public, 'bug visible'); eq(L.state.phase, 'debug');
    r = await W.aiRequest(tok, 'isBalanced("(()") returns true but unclosed openers must give false'); ok(r.run.all_public);
    await W.submit(tok);
    const s = W.sessionByToken(tok), sc = s.scores;
    eq(s.status, 'submitted'); eq(Math.round(Object.values(sc.buckets).reduce((a, b) => a + b.points, 0) * 10) / 10, sc.total); ok(sc.total <= 100);
    eq(sc.buckets.debug_test_cases.points, 20); ok(Object.values(sc.buckets).every((b) => b.criteria.every((c) => c.evidence)));
    await rejects(() => W.aiRequest(tok, 'more'));
  });
  test('vague debug prompt does not fix the bug', async () => {
    fresh(); const tok = newSession('balanced-brackets'), W = QB.workflow;
    await W.aiRequest(tok, GOOD); await W.lockPhase(tok); ok(!(await W.aiRequest(tok, 'fix it')).run.all_public);
  });
  test('token accounting equals meter; budget conserved', async () => {
    fresh(); const tok = newSession('balanced-brackets'), W = QB.workflow;
    await W.aiRequest(tok, GOOD); await W.aiRequest(tok, 'Also handle the empty string. Please make it code only.');
    const s = W.sessionByToken(tok), m = (await W.clientState(tok)).meter;
    eq(m.used, W.callsOf(s.id).reduce((a, c) => a + c.tokens_in_sent + c.tokens_out, 0)); eq(m.used + m.remaining, s.token_budget); ok(m.saved > 0);
  });
  test('budget enforced', async () => {
    fresh(); const tok = newSession('balanced-brackets', { tokenBudget: 400 });
    await rejects(() => QB.workflow.aiRequest(tok, Array.from({ length: 300 }, (_, i) => 'detail' + i).join(' ')), 'insufficient_budget');
  });
  test('timer expiry auto-submits', async () => {
    fresh(); QB.clock.setVirtual(1e6); const tok = newSession('balanced-brackets', { timeLimitMin: 5 });
    await QB.workflow.aiRequest(tok, GOOD); QB.clock.advance(305);
    const s = await QB.workflow.refresh(tok); eq(s.status, 'submitted'); eq(s.end_reason, 'time_expired'); ok(s.total > 0); QB.clock.clear();
  });
  test('autosave + revisions', async () => {
    fresh(); const tok = newSession('balanced-brackets'), W = QB.workflow;
    await W.autosave(tok, 'function isBalanced(s){return true}'); eq(W.sessionByToken(tok).draft_code, 'function isBalanced(s){return true}');
    await W.runCode(tok, 'function isBalanced(s){return false}'); ok((await W.clientState(tok)).revisions.length > 0);
  });
  test('hidden tests never leak to the candidate view', async () => {
    fresh(); const tok = newSession('balanced-brackets'), r = await QB.workflow.aiRequest(tok, GOOD), blob = JSON.stringify(r.run) + JSON.stringify(r.state);
    eq(r.run.public.length, 4); ok(!blob.includes('"h2"')); ok(!blob.includes('"tag"'));
  });
  test('gemini provider: request shape + usage parsing (stubbed fetch)', async () => {
    const orig = window.fetch; let seen;
    window.fetch = async (url, o) => { seen = { url, o }; return { ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: '```js\nx\n```ok' }] } }], usageMetadata: { promptTokenCount: 77, candidatesTokenCount: 12 } }) }; };
    try {
      const out = await QB.providers.GeminiProvider('KEY', 'm').generate({ system: 's', sent_text: 'hi', max_output_tokens: 300 });
      eq(out.tokensIn, 77); eq(out.tokensOut, 12); ok(!seen.url.includes('KEY'), 'key not in URL'); eq(seen.o.headers['x-goog-api-key'], 'KEY'); eq(JSON.parse(seen.o.body).generationConfig.maxOutputTokens, 300);
    } finally { window.fetch = orig; }
  });
  test('provider failure falls back to the simulator', async () => {
    fresh(); const tok = newSession('balanced-brackets'), orig = window.fetch;
    QB.settings.set({ provider: 'gemini', geminiKey: 'x' }); window.fetch = async () => { throw new Error('offline'); };
    try { const r = await QB.workflow.aiRequest(tok, GOOD); ok(/fallback/.test(r.call.provider)); ok(r.code); } finally { window.fetch = orig; QB.settings.set({ provider: 'auto', geminiKey: '' }); }
  });

  // ---------------------------------------------------------------- seeding + export
  test('five synthetic candidates are scored, ranked and discriminate', async () => {
    fresh(); await QB.seed.seedSynthetic(); const rows = QB.workflow.allScorecards();
    eq(rows.length, 5); const t = rows.map((r) => r.effective_total); eq(JSON.stringify(t), JSON.stringify([...t].sort((a, b) => b - a)));
    ok(t.every((x) => x >= 0 && x <= 100)); ok(Math.max(...t) - Math.min(...t) > 20, 'scores discriminate: ' + t.join(',')); ok(rows.every((r) => r.metrics.used > 0));
    window.__rows = rows.map((r) => ({ n: r.candidate_name, t: r.effective_total, used: r.metrics.used, pct: r.metrics.pct, saved: r.metrics.saved_pct, q: r.metrics.quadrant }));
  });
  test('review adjustments are bounded', () => {
    const rows = QB.workflow.allScorecards(), r = rows[0], eff = QB.scoring.applyReview(r.scores, { adjustments: { prompt_quality: 99, test_cases: -99 } });
    eq(eff.buckets.prompt_quality, r.scores.buckets.prompt_quality.max); eq(eff.buckets.test_cases, 0);
  });
  test('xlsx export is a valid zip with the expected sheets', () => {
    const bytes = QB.xlsx.buildScorecardWorkbook(QB.workflow.allScorecards());
    eq(bytes[0], 0x50); eq(bytes[1], 0x4b); ok(bytes.length > 5000); window.__xlsx = btoa(String.fromCharCode(...bytes));
  });

  window.runAll = async function () {
    const out = document.getElementById('out'); out.innerHTML = '';
    let pass = 0, fail = 0;
    for (const [name, fn] of tests) {
      const li = document.createElement('div');
      try { await fn(); pass++; li.textContent = '✓ ' + name; li.style.color = '#14603a'; }
      catch (e) { fail++; li.textContent = '✗ ' + name + ' — ' + e.message; li.style.color = '#8a1f17'; console.error(name, e); }
      out.appendChild(li);
    }
    document.getElementById('summary').textContent = `${pass} passed, ${fail} failed`; window.__done = { pass, fail };
    QB.db.persist = true; QB.db.load();
  };
})();
