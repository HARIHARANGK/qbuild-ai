/* Staff views: dashboard, challenge configuration, scorecards, scorecard detail, analytics. */
(function () {
  const QB = window.QB, ui = QB.ui, esc = ui.esc, W = () => QB.workflow;
  const STAFF = ['admin', 'evaluator'];
  const baseUrl = () => location.href.split('#')[0];
  const f1 = (n) => Number(n).toFixed(1);

  // ================================================================== dashboard
  ui.add(/^admin$/, async () => {
    if (!ui.requireRole(...STAFF)) return;
    const isAdmin = ui.role() === 'admin', D = QB.db.data, settings = QB.settings.get(), pool = QB.sandbox.stats();
    const sessions = [...D.sessions].reverse().slice(0, 25);
    const chName = (id) => (QB.db.get('challenges', id) || {}).title || '?';
    const html = `
      <div class="spread"><h1>Assessment dashboard</h1><div class="row"><button class="btn" id="b-export">&#8681; Export scorecards (Excel)</button>
        ${isAdmin ? '<a class="btn primary" href="#/admin/challenge/new">+ New challenge</a>' : ''}</div></div>
      <div class="grid g4" style="margin:1rem 0">
        <div class="card kpi"><div class="v">${D.challenges.length}</div><div class="l">challenges configured</div></div>
        <div class="card kpi"><div class="v">${D.sessions.filter((s) => s.status === 'submitted').length}</div><div class="l">submitted sessions</div></div>
        <div class="card kpi"><div class="v">${D.sessions.filter((s) => s.status === 'active').length}</div><div class="l">in progress</div></div>
        <div class="card kpi"><div class="v">${pool.runs}</div><div class="l">sandbox runs this tab &middot; avg ${pool.avg_ms} ms &middot; queue peak ${pool.peak_queue}/${pool.workers} workers</div></div></div>
      <div class="card"><h2>Challenges</h2><div class="scroll"><table><tr><th>Challenge</th><th>Level</th><th>Function</th><th class="num">Tests</th><th class="num">Time</th><th class="num">Token budget</th><th class="num">Sessions</th><th></th></tr>
        ${D.challenges.map((c) => `<tr><td><b>${esc(c.title)}</b></td><td>${ui.chip(c.difficulty)}</td><td class="mono">${esc(c.signature)}</td><td class="num">${c.tests.length}</td><td class="num">${c.time_limit_min} min</td>
          <td class="num">${ui.num(c.token_budget)}</td><td class="num">${D.sessions.filter((s) => s.challenge_id === c.id).length}</td>
          <td class="right">${isAdmin ? `<a class="btn sm" href="#/admin/challenge/${c.id}">Configure</a> <a class="btn sm" href="#/admin/challenge/new?from=${c.id}">Duplicate</a>` : ''}</td></tr>`).join('')}</table></div></div>
      ${isAdmin ? `<div class="card"><h2>Launch sessions</h2><form id="launch" class="grid g4" style="align-items:end">
        <div><label>Challenge</label><select name="challenge_id">${D.challenges.map((c) => `<option value="${c.id}">${esc(c.title)}</option>`).join('')}</select></div>
        <div><label>Token budget (blank = default)</label><input type="number" name="token_budget" min="300" placeholder="default"></div>
        <div><label>Time limit, min (blank = default)</label><input type="number" name="time_limit_min" min="5" placeholder="default"></div><div></div>
        <div style="grid-column:1/4"><label>Candidate names (one per line or comma-separated)</label><textarea name="names" rows="2" placeholder="Jane Doe&#10;John Smith"></textarea></div>
        <div><button class="btn primary">Create invites</button></div></form></div>
        <div class="card"><h2>AI provider &amp; pricing</h2>
          <div class="note" style="margin-bottom:.7rem">The offline simulator needs no key. If you enter a Gemini key it is stored <b>in this browser's localStorage and sent from the browser</b> &mdash; use a restricted/throw-away key and only on a machine you trust. The live Gemini path is untested against the real API.</div>
          <form id="settings" class="grid g4" style="align-items:end">
            <div><label>Provider</label><select name="provider">${['auto', 'mock', 'gemini'].map((p) => `<option ${settings.provider === p ? 'selected' : ''}>${p}</option>`).join('')}</select></div>
            <div><label>Gemini API key</label><input type="password" name="geminiKey" value="${esc(settings.geminiKey)}" autocomplete="off"></div>
            <div><label>Gemini model</label><input type="text" name="geminiModel" value="${esc(settings.geminiModel)}"></div>
            <div></div>
            <div><label>$ / 1K input tokens</label><input type="number" step="0.0001" name="priceIn" value="${settings.priceIn}"></div>
            <div><label>$ / 1K output tokens</label><input type="number" step="0.0001" name="priceOut" value="${settings.priceOut}"></div>
            <div><button class="btn good">Save settings</button></div>
            <div class="right"><button type="button" class="btn danger" id="b-reset">Reset all demo data</button></div></form></div>` : ''}
      <div class="card"><h2>Recent sessions</h2><div class="scroll"><table><tr><th>Candidate</th><th>Challenge</th><th>Status</th><th class="num">Score</th><th>Invite link (this browser)</th><th></th></tr>
        ${sessions.map((s) => `<tr><td>${esc(s.candidate_name)} ${s.synthetic ? ui.chip('synthetic', 'violet') : ''}</td><td>${esc(chName(s.challenge_id))}</td>
          <td>${ui.chip(s.status, s.status === 'submitted' ? 'ok' : s.status === 'active' ? 'info' : '')}</td><td class="num">${s.total != null ? f1(s.total) : '-'}</td>
          <td class="mono small">${['invited', 'active'].includes(s.status) ? esc(baseUrl() + '#/s/' + s.token) : '-'}</td>
          <td class="right">${s.status === 'submitted' ? `<a class="btn sm" href="#/admin/session/${s.id}">Scorecard</a>` : ''}</td></tr>`).join('')}</table></div></div>`;
    ui.app().innerHTML = ui.staffShell('dash', html);
    ui.$('b-export').onclick = () => exportRows(W().allScorecards(), 'qbuild_ai_scorecards.xlsx');
    if (isAdmin) {
      ui.$('launch').onsubmit = (e) => {
        e.preventDefault();
        const fd = new FormData(e.target), names = String(fd.get('names')).split(/[\n,]/).map((n) => n.trim()).filter(Boolean);
        if (!names.length) return ui.toast('Enter at least one candidate name.', 'error');
        try { for (const n of names) W().createInvite(parseInt(fd.get('challenge_id'), 10), n, { tokenBudget: fd.get('token_budget'), timeLimitMin: fd.get('time_limit_min') }); }
        catch (err) { return ui.toast(err.message, 'error'); }
        ui.toast(`Launched ${names.length} session(s). Share the invite links below.`, 'success'); ui.route();
      };
      ui.$('settings').onsubmit = (e) => {
        e.preventDefault(); const fd = new FormData(e.target);
        QB.settings.set({ provider: fd.get('provider'), geminiKey: String(fd.get('geminiKey')).trim(), geminiModel: String(fd.get('geminiModel')).trim() || 'gemini-2.0-flash', priceIn: parseFloat(fd.get('priceIn')) || 0, priceOut: parseFloat(fd.get('priceOut')) || 0 });
        ui.toast('Settings saved.', 'success');
      };
      ui.$('b-reset').onclick = async () => {
        if (!confirm('Delete ALL challenges, sessions and scores in this browser and rebuild the demo data?')) return;
        QB.db.reset(); await QB.bootData(); ui.toast('Demo data rebuilt.', 'success'); ui.route();
      };
    }
  });

  function exportRows(rows, name) {
    if (!rows.length) return ui.toast('Nothing to export yet.', 'error');
    QB.xlsx.download(name, QB.xlsx.buildScorecardWorkbook(rows));
  }

  // ================================================================== challenge form
  function validatePayload(fd) {
    const errors = [], g = (k) => String(fd.get(k) == null ? '' : fd.get(k)).trim();
    const data = { title: g('title'), slug: g('slug'), difficulty: g('difficulty'), statement: g('statement'), function_name: g('function_name'), signature: g('signature'), mock_key: g('mock_key'), reference_solution: g('reference_solution') };
    for (const [k, label] of [['title', 'Title'], ['statement', 'Statement'], ['function_name', 'Function name'], ['signature', 'Signature'], ['reference_solution', 'Reference solution']]) if (!data[k]) errors.push(`${label} is required.`);
    if (data.function_name && !/^[A-Za-z_$][\w$]*$/.test(data.function_name)) errors.push('Function name must be a valid JavaScript identifier.');
    data.slug = (data.slug || data.title).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'challenge';
    data.time_limit_min = parseInt(g('time_limit_min'), 10); data.token_budget = parseInt(g('token_budget'), 10);
    if (!(data.time_limit_min >= 5 && data.time_limit_min <= 240)) errors.push('Time limit must be 5-240 minutes.');
    if (!(data.token_budget >= 300 && data.token_budget <= 200000)) errors.push('Token budget must be 300-200000.');
    data.languages = ['javascript'];
    const parse = (k, name, type) => { try { const v = JSON.parse(g(k)); if (type === 'array' ? !Array.isArray(v) : (typeof v !== 'object' || Array.isArray(v) || !v)) { errors.push(`${name}: expected ${type}`); return null; } return v; } catch (e) { errors.push(`${name}: invalid JSON (${e.message})`); return null; } };
    const tests = parse('tests', 'Tests', 'array');
    if (tests) {
      const ids = new Set();
      for (const t of tests) {
        if (!(t && typeof t === 'object' && 'id' in t && Array.isArray(t.args) && 'expected' in t && 'public' in t)) { errors.push('Tests: every test needs id, args (array), expected, public (true/false).'); break; }
        if (ids.has(t.id)) errors.push(`Tests: duplicate id ${t.id}.`); ids.add(t.id);
      }
      if (!tests.some((t) => t && t.public) || tests.every((t) => t && t.public)) errors.push('Tests: include at least one public and one hidden test.');
    }
    const bug = parse('bug_spec', 'Bug spec', 'object');
    if (bug && !(bug.rules && bug.fallback_code && bug.revealing_tests)) errors.push('Bug spec needs rules, fallback_code and revealing_tests.');
    const qs = parse('quality_spec', 'Quality spec', 'object');
    if (qs) { if (!(qs.topic && qs.groups)) errors.push('Quality spec needs topic and groups.'); else for (const gr of qs.groups) { try { new RegExp(gr.regex); } catch (e) { errors.push(`Quality spec: bad regex in group "${gr.key}"`); } } }
    const rub = JSON.parse(JSON.stringify(QB.DEFAULT_RUBRIC)), n = (k, d) => { const v = parseFloat(g(k)); return Number.isFinite(v) ? v : d; };
    for (const k of Object.keys(rub.prompt_quality.criteria)) rub.prompt_quality.criteria[k] = n('pq_' + k, rub.prompt_quality.criteria[k]);
    rub.prompt_quality.max = Object.values(rub.prompt_quality.criteria).reduce((a, b) => a + b, 0);
    rub.prompt_improvement.quality_gain = n('pi_quality_gain', 5); rub.prompt_improvement.test_gain = n('pi_test_gain', 5);
    rub.prompt_improvement.max = rub.prompt_improvement.quality_gain + rub.prompt_improvement.test_gain;
    rub.test_cases.max = n('tc_max', 30); rub.test_cases.public_weight = n('tc_public_weight', 0.4);
    rub.debug_test_cases.max = n('dt_max', 20); rub.debug_test_cases.bug_tests_weight = n('dt_bug_weight', 0.7);
    const total = rub.prompt_quality.max + rub.prompt_improvement.max + rub.test_cases.max + rub.debug_test_cases.max;
    if (Math.abs(total - 100) > 0.01) errors.push(`Rubric must total 100 points (currently ${total}).`);
    if (![rub.test_cases.public_weight, rub.debug_test_cases.bug_tests_weight].every((v) => v >= 0 && v <= 1)) errors.push('Weights must be between 0 and 1.');
    Object.assign(data, { tests, bug_spec: bug, quality_spec: qs, rubric: rub });
    return [data, errors];
  }

  async function validateLive(data) {
    const { tests, function_name: fn, bug_spec: bs } = data, run = (c) => QB.sandbox.run(c, fn, tests);
    const ref = await run(data.reference_solution);
    const report = { reference: { passed: ref.results.filter((r) => r.passed).length, total: ref.results.length, failing: ref.results.filter((r) => !r.passed).map((r) => r.id), error: ref.error }, rules: [] };
    for (const rule of bs.rules) {
      if (!data.reference_solution.includes(rule.find)) { report.rules.push({ id: rule.id, ok: false, note: '`find` text not present in the reference solution' }); continue; }
      const res = await run(data.reference_solution.replace(rule.find, () => rule.replace)), failing = res.results.filter((r) => !r.passed).map((r) => r.id);
      const revealed = bs.revealing_tests.filter((t) => failing.includes(t)), pub = res.results.some((r) => r.public && !r.passed);
      report.rules.push({ id: rule.id, ok: !!(revealed.length && pub), failing, note: revealed.length && pub ? 'observable via a public test' : 'bug is not observable through a revealing public test' });
    }
    const fb = await run(bs.fallback_code); report.fallback = { failing: fb.results.filter((r) => !r.passed).map((r) => r.id) };
    return report;
  }

  ui.add(/^admin\/challenge\/(new|\d+)$/, async (m, q) => {
    if (!ui.requireRole('admin')) return;
    const existing = m[1] === 'new' ? null : QB.db.get('challenges', parseInt(m[1], 10));
    if (m[1] !== 'new' && !existing) { ui.toast('Challenge not found.', 'error'); location.hash = '#/admin'; return; }
    const src = existing || (() => { const base = QB.db.get('challenges', parseInt(q.get('from'), 10)) || QB.db.data.challenges[0]; return { ...base, title: '', slug: '', statement: '', function_name: '', signature: '', reference_solution: '' }; })();
    renderForm(existing, { title: src.title, slug: src.slug, difficulty: src.difficulty, statement: src.statement, function_name: src.function_name, signature: src.signature, time_limit_min: src.time_limit_min,
      token_budget: src.token_budget, mock_key: src.mock_key || '', reference_solution: src.reference_solution, tests: JSON.stringify(src.tests, null, 1), bug_spec: JSON.stringify(src.bug_spec, null, 1),
      quality_spec: JSON.stringify(src.quality_spec, null, 1), rubric: src.rubric }, null, []);
  });

  function renderForm(existing, v, report, errors) {
    const rub = v.rubric, pq = rub.prompt_quality.criteria, pi = rub.prompt_improvement, tc = rub.test_cases, dt = rub.debug_test_cases;
    const inp = (name, val, extra) => `<input type="${extra && extra.type || 'text'}" name="${name}" value="${esc(val)}" ${extra && extra.step ? `step="${extra.step}"` : ''}>`;
    const html = `<div class="spread"><h1>${existing ? 'Configure: ' + esc(existing.title) : 'New challenge'}</h1><a class="btn" href="#/admin">&larr; Back</a></div>
      ${errors.length ? `<div class="errbox"><b>Please fix:</b><ul>${errors.map((e) => `<li>${esc(e)}</li>`).join('')}</ul></div>` : ''}
      ${report ? `<div class="card" style="margin:1rem 0"><h2>Validation report</h2>
        <p><b>Reference solution:</b> ${report.reference.passed}/${report.reference.total} tests pass ${report.reference.passed === report.reference.total ? ui.chip('OK', 'ok') : ui.chip('fix needed', 'danger') + ' failing: ' + esc(report.reference.failing.join(', ')) + ' ' + esc(report.reference.error || '')}</p>
        ${report.rules.map((r) => `<p><b>Bug rule <code>${esc(r.id)}</code>:</b> ${ui.chip(r.ok ? 'valid' : 'not valid', r.ok ? 'ok' : 'danger')} ${esc(r.note)}${r.failing ? ' &middot; fails ' + esc(r.failing.join(', ')) : ''}</p>`).join('')}
        <p><b>Fallback code</b> fails: ${esc(report.fallback.failing.join(', ') || 'nothing (it should fail at least one revealing test!)')}</p></div>` : ''}
      <form id="cform" class="grid" style="gap:1rem;margin-top:1rem">
        <div class="card"><h2>1. Statement</h2><div class="grid g3"><div><label>Title</label>${inp('title', v.title)}</div><div><label>Slug</label>${inp('slug', v.slug)}</div>
          <div><label>Difficulty</label><select name="difficulty">${['Easy', 'Medium', 'Hard'].map((d) => `<option ${v.difficulty === d ? 'selected' : ''}>${d}</option>`).join('')}</select></div></div>
          <label>Problem statement (shown to the candidate)</label><textarea name="statement" rows="8">${esc(v.statement)}</textarea>
          <div class="grid g3"><div><label>Function name</label>${inp('function_name', v.function_name)}</div><div><label>Signature</label>${inp('signature', v.signature)}</div>
          <div><label>Language</label><p style="margin:.3rem 0">JavaScript (sandboxed Web Worker)</p><span class="hint">More runtimes plug into js/sandbox.js</span></div></div></div>
        <div class="card"><h2>2. Time &amp; token budget</h2><div class="grid g3"><div><label>Time limit (minutes)</label>${inp('time_limit_min', v.time_limit_min, { type: 'number' })}</div>
          <div><label>Token budget per candidate</label>${inp('token_budget', v.token_budget, { type: 'number' })}</div>
          <div><label>Simulator template key</label>${inp('mock_key', v.mock_key)}<span class="hint">Offline assistant only. Custom challenges fall back to a generic simulator.</span></div></div></div>
        <div class="card"><h2>3. Scoring rubric (must total 100)</h2><h4>Prompt Quality criteria (sum = bucket max)</h4>
          <div class="grid" style="grid-template-columns:repeat(5,1fr)">${[['clarity', 'Task clarity'], ['io_spec', 'I/O spec'], ['coverage', 'Requirement coverage'], ['examples', 'Examples'], ['concise', 'Conciseness']].map(([k, l]) => `<div><label>${l}</label>${inp('pq_' + k, pq[k], { type: 'number', step: '0.5' })}</div>`).join('')}</div>
          <h4 style="margin-top:.8rem">Other buckets</h4><div class="grid" style="grid-template-columns:repeat(6,1fr)">
          <div><label>Improve: spec gain</label>${inp('pi_quality_gain', pi.quality_gain, { type: 'number', step: '0.5' })}</div><div><label>Improve: test gain</label>${inp('pi_test_gain', pi.test_gain, { type: 'number', step: '0.5' })}</div>
          <div><label>Test Cases max</label>${inp('tc_max', tc.max, { type: 'number', step: '0.5' })}</div><div><label>Public share (0-1)</label>${inp('tc_public_weight', tc.public_weight, { type: 'number', step: '0.05' })}</div>
          <div><label>Debug max</label>${inp('dt_max', dt.max, { type: 'number', step: '0.5' })}</div><div><label>Bug-test share (0-1)</label>${inp('dt_bug_weight', dt.bug_tests_weight, { type: 'number', step: '0.05' })}</div></div></div>
        <div class="card"><h2>4. Tests</h2><label>Test cases (JSON). <code>public:true</code> tests are visible to candidates; hidden tests only report pass counts.</label>
          <textarea class="code" name="tests" rows="14">${esc(v.tests)}</textarea><label>Reference solution (never shown to candidates)</label><textarea class="code" name="reference_solution" rows="12">${esc(v.reference_solution)}</textarea></div>
        <div class="card"><h2>5. Controlled bug &amp; prompt-quality spec</h2><label>Bug spec: ordered mutation <code>rules</code> (find/replace), <code>fallback_code</code>, <code>revealing_tests</code>, <code>fix_signals</code></label>
          <textarea class="code" name="bug_spec" rows="14">${esc(v.bug_spec)}</textarea><label>Quality spec: <code>topic</code>, <code>inputs</code>, <code>outputs</code>, requirement <code>groups</code> (regex per requirement area)</label>
          <textarea class="code" name="quality_spec" rows="14">${esc(v.quality_spec)}</textarea></div>
        <div class="row"><button class="btn good" value="save">Save challenge</button><button type="button" class="btn" id="b-validate">Validate in sandbox (reference + bug rules)</button></div></form>`;
    ui.app().innerHTML = ui.staffShell('dash', html);
    const form = ui.$('cform'), snapshot = () => { const fd = new FormData(form), view = {}; for (const [k, val] of fd.entries()) view[k] = val; return fd; };
    const rerender = (fd, rep, errs) => { const o = {}; for (const [k, val] of fd.entries()) o[k] = val; const [data] = validatePayload(fd); renderForm(existing, { ...o, rubric: data.rubric }, rep, errs); };
    form.onsubmit = (e) => {
      e.preventDefault(); const fd = snapshot(), [data, errs] = validatePayload(fd);
      if (errs.length) { rerender(fd, null, errs); window.scrollTo(0, 0); return; }
      const row = { title: data.title, slug: data.slug, difficulty: data.difficulty, statement: data.statement, function_name: data.function_name, signature: data.signature, languages: data.languages, time_limit_min: data.time_limit_min,
        token_budget: data.token_budget, rubric: data.rubric, tests: data.tests, bug_spec: data.bug_spec, quality_spec: data.quality_spec, reference_solution: data.reference_solution, mock_key: data.mock_key };
      if (existing) { QB.db.update('challenges', existing.id, row); ui.toast('Challenge updated.', 'success'); }
      else { if (QB.db.data.challenges.some((c) => c.slug === row.slug)) row.slug += '-' + (Date.now() % 10000); QB.db.insert('challenges', { ...row, active: true, created_at: Date.now() / 1000 }); ui.toast('Challenge created.', 'success'); }
      location.hash = '#/admin';
    };
    ui.$('b-validate').onclick = async () => {
      const fd = snapshot(), [data, errs] = validatePayload(fd);
      if (errs.length) { rerender(fd, null, errs); window.scrollTo(0, 0); return; }
      const b = ui.busy('Running reference solution and bug rules in the sandbox...'); let rep;
      try { rep = await validateLive(data); } catch (e) { b.close(); return ui.toast(e.message, 'error'); } b.close();
      rerender(fd, rep, []); window.scrollTo(0, 0);
    };
  }

  // ================================================================== candidates list
  ui.add(/^admin\/candidates$/, (m, q) => {
    if (!ui.requireRole(...STAFF)) return;
    const sel = parseInt(q.get('challenge'), 10) || null, rows = W().allScorecards(sel);
    const html = `<div class="spread"><h1>Candidate scorecards</h1><div class="row"><select id="f-ch"><option value="">All challenges</option>${QB.db.data.challenges.map((c) => `<option value="${c.id}" ${sel === c.id ? 'selected' : ''}>${esc(c.title)}</option>`).join('')}</select>
      <button class="btn primary" id="b-export">&#8681; Export to Excel</button></div></div>
      <div class="card" style="margin-top:1rem"><div class="scroll"><table><tr><th>#</th><th>Candidate</th><th>Challenge</th><th class="num">Total</th><th class="num">Prompt Q /40</th><th class="num">Improve /10</th><th class="num">Tests /30</th><th class="num">Debug /20</th><th>Token use</th><th class="num">Saved</th><th>Profile</th><th></th></tr>
      ${rows.map((r) => { const b = r.effective_buckets, mt = r.metrics;
        return `<tr><td>${r.rank}</td><td><b>${esc(r.candidate_name)}</b> ${r.synthetic ? ui.chip('synthetic', 'violet') : ''}${r.adjusted ? ' ' + ui.chip('adjusted', 'info') : ''}</td><td>${esc(r.challenge_title)}</td>
          <td class="num"><b style="font-size:1.1rem">${f1(r.effective_total)}</b></td><td class="num">${f1(b.prompt_quality)}</td><td class="num">${f1(b.prompt_improvement)}</td><td class="num">${f1(b.test_cases)}</td><td class="num">${f1(b.debug_test_cases)}</td>
          <td style="min-width:150px"><div class="small">${ui.num(mt.used)} / ${ui.num(mt.budget)} (${Math.round(mt.pct)}%)</div><div class="bar thin ${ui.barCls(mt.pct)}"><i style="width:${Math.min(100, mt.pct)}%"></i></div></td>
          <td class="num">${Math.round(mt.saved_pct)}%</td><td>${ui.chip(mt.quadrant, mt.quadrant === 'Efficient expert' ? 'ok' : ['Correct but costly', 'Under-prompted'].includes(mt.quadrant) ? 'warn' : 'danger')}</td>
          <td class="right"><a class="btn sm" href="#/admin/session/${r.id}">Open</a></td></tr>`; }).join('') || '<tr><td colspan="12" class="muted center">No submitted sessions yet.</td></tr>'}</table></div></div>`;
    ui.app().innerHTML = ui.staffShell('cands', html);
    ui.$('f-ch').onchange = (e) => { location.hash = '#/admin/candidates' + (e.target.value ? '?challenge=' + e.target.value : ''); };
    ui.$('b-export').onclick = () => exportRows(rows, 'qbuild_ai_scorecards.xlsx');
  });

  // ================================================================== scorecard
  function lineDiff(prev, cur) {
    const a = prev ? prev.split('\n') : [], b = (cur || '').split('\n'), n = a.length, m = b.length, dp = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    const ops = []; let i = 0, j = 0;
    while (i < n && j < m) { if (a[i] === b[j]) { ops.push(['ctx', a[i]]); i++; j++; } else if (dp[i + 1][j] >= dp[i][j + 1]) ops.push(['del', a[i++]]); else ops.push(['add', b[j++]]); }
    while (i < n) ops.push(['del', a[i++]]); while (j < m) ops.push(['add', b[j++]]);
    const keep = ops.map((o, k) => o[0] !== 'ctx' || (ops[k - 1] && ops[k - 1][0] !== 'ctx') || (ops[k + 1] && ops[k + 1][0] !== 'ctx'));
    return ops.filter((_, k) => keep[k]).map(([t, s]) => `<span class="${t}">${t === 'add' ? '+' : t === 'del' ? '-' : ' '} ${esc(s)}</span>`).join('\n');
  }

  ui.add(/^admin\/session\/(\d+)$/, (m) => {
    if (!ui.requireRole(...STAFF)) return;
    const id = parseInt(m[1], 10), s = QB.db.get('sessions', id);
    if (!s) { ui.app().innerHTML = ui.staffShell('cands', '<div class="card"><h2>Session not found</h2></div>'); return; }
    const ch = W().challenge(s.challenge_id), calls = W().callsOf(id), runs = W().runsOf(id), events = W().eventsOf(id), scores = s.scores;
    let body;
    if (!scores) body = `<div class="card"><p>This session is <b>${esc(s.status)}</b>; the scorecard becomes available after submission.</p></div>`;
    else {
      const eff = QB.scoring.applyReview(scores, s.review), row = { ...s, effective_total: eff.total }, mt = W().sessionMetrics(row, calls, QB.settings.get()), integ = W().integritySummary(events);
      const revs = W().revisionsOf(id); let prev = '';
      const revHtml = revs.map((r, i) => { const label = { ai: 'AI generated', manual: 'Edited / run by candidate', bug: 'Bug injected by platform', autosave: 'Autosave' }[r.source] || r.source, d = lineDiff(prev, r.code); prev = r.code;
        return `<details><summary>${i + 1}. ${esc(label)} <span class="muted small">${ui.fmtClock(r.ts)} &middot; ${esc(r.phase)}${r.note ? ' &middot; ' + esc(r.note) : ''}</span></summary><pre class="diff">${d}</pre></details>`; }).join('') || '<p class="muted">No revisions.</p>';
      body = `
      <div class="grid" style="grid-template-columns:minmax(280px,1fr) 2fr;margin-top:1rem">
        <div class="card"><div class="score-hero"><div class="donut" style="--p:${eff.total}"><b>${Math.round(eff.total)}</b></div>
          <div><div class="small muted">Total score /100</div>${eff.adjusted ? `<div class="chip info">evaluator-adjusted (auto ${scores.total})</div>` : ''}
          <div style="margin-top:.4rem">${ui.chip(mt.quadrant, mt.quadrant === 'Efficient expert' ? 'ok' : mt.quadrant === 'Costly & incorrect' ? 'danger' : 'warn')}</div>
          <div class="small muted" style="margin-top:.4rem">Ended: ${esc((s.end_reason || '').replace(/_/g, ' '))}<br>${ui.fmtDt(s.started_at)} &rarr; ${ui.fmtDt(s.ended_at)}${mt.minutes ? ` (${mt.minutes} min)` : ''}</div></div></div>
          ${Object.values(scores.buckets).map((b) => `<div style="margin-top:.8rem"><div class="spread small"><b>${esc(b.label)}</b><span>${f1(eff.buckets[b.key])} / ${b.max}</span></div><div class="bar thin"><i style="width:${(eff.buckets[b.key] / b.max) * 100}%"></i></div></div>`).join('')}
          ${scores.notes.map((n) => `<p class="small muted">&bull; ${esc(n)}</p>`).join('')}</div>
        <div class="card"><h2>Token analytics</h2><div class="grid g4">
          <div class="card kpi"><div class="v">${ui.num(mt.used)}</div><div class="l">tokens used (${Math.round(mt.pct)}% of ${ui.num(mt.budget)})</div></div>
          <div class="card kpi"><div class="v">${mt.calls}</div><div class="l">AI requests ${mt.high_calls ? `&middot; <span style="color:var(--red)">${mt.high_calls} high-consumption</span>` : ''}</div></div>
          <div class="card kpi"><div class="v">${ui.num(mt.saved)}</div><div class="l">tokens saved by optimizer (${mt.saved_pct}% of input)</div></div>
          <div class="card kpi"><div class="v">$${mt.cost.toFixed(4)}</div><div class="l">est. cost &middot; $${mt.cost_naive.toFixed(4)} without optimizer</div></div></div>
          <div class="grid g2" style="margin-top:.8rem"><div><h4>Tokens per request</h4>${QB.charts.sparkline(calls.map(QB.tokens.callCost), 260, 54, s.token_budget)}
            <p class="small muted">Input ${mt.used_in} + output ${mt.used_out}. ${mt.tokens_to_green ? `First all-public-green after ${mt.tokens_to_green} tokens.` : ''}${mt.score_per_1k ? ` Score per 1K tokens: <b>${mt.score_per_1k}</b>.` : ''}</p></div>
            <div><h4>Context-reduction techniques applied</h4>${Object.entries(mt.techniques).map(([k, v]) => `<div class="spread small"><span>${esc(k)}</span><b>-${v}</b></div>`).join('') || '<p class="small muted">None triggered.</p>'}</div></div></div></div>
      <div class="card" style="margin-top:1rem"><h2>Why this score? (explainable)</h2>${Object.values(scores.buckets).map((b) => `<h3 style="margin-top:1rem">${esc(b.label)} &mdash; ${f1(b.points)} / ${b.max}</h3><p class="small muted">${esc(b.summary)}</p>
        ${b.criteria.map((c) => `<div class="crit"><div><b>${esc(c.label)}</b></div><div class="mono">${f1(c.points)}/${c.max}</div><div class="ev">${esc(c.evidence)}</div></div>`).join('')}`).join('')}</div>
      <div class="grid g2" style="margin-top:1rem">
        <div class="card"><h2>Prompt history &amp; token log</h2>${calls.map((c, i) => `<details ${i === 0 ? 'open' : ''} style="margin-bottom:.5rem"><summary>#${i + 1} ${ui.chip(c.phase)} ${ui.chip(c.tokens_in_sent + c.tokens_out + ' tok', 'info')}
          ${(c.flags || {}).high_consumption ? ui.chip('high consumption', 'danger') : ''} ${c.pass_after != null ? ui.chip(Math.round(c.pass_after * 100) + '% tests pass after', c.pass_after === 1 ? 'ok' : 'warn') : ''} <span class="muted small">${ui.fmtClock(c.ts)}</span></summary>
          <p class="small"><b>Typed (${c.tokens_in_raw} tok):</b></p><pre class="diff" style="max-height:130px;color:#e6edf5;white-space:pre-wrap">${esc(c.user_prompt)}</pre>
          <p class="small"><b>Sent after optimization (${c.tokens_in_sent} tok; naive ${c.tokens_naive}):</b></p><pre class="diff" style="max-height:130px;color:#b6c4d3;white-space:pre-wrap">${esc(c.sent_prompt)}</pre>
          ${(c.techniques || []).map((t) => ui.chip(`${t.label} (-${t.saved})`, 'violet')).join(' ')}<p class="small muted">Reply: ${c.tokens_out} tokens &middot; ${esc(c.provider)} &middot; ${c.latency_ms} ms</p></details>`).join('') || '<p class="muted">No AI requests.</p>'}</div>
        <div class="card"><h2>Test-run timeline</h2><div class="scroll"><table><tr><th>Time</th><th>Phase</th><th>Trigger</th><th class="num">Public</th><th class="num">Hidden</th></tr>
          ${runs.map((r) => `<tr><td>${ui.fmtClock(r.ts)}</td><td>${esc(r.phase)}</td><td>${esc(r.trigger)}</td><td class="num">${ui.chip(r.public_passed + '/' + r.public_total, r.public_passed === r.public_total ? 'ok' : 'warn')}</td><td class="num">${ui.chip(r.hidden_passed + '/' + r.hidden_total, r.hidden_passed === r.hidden_total ? 'ok' : 'warn')}</td></tr>`).join('')}</table></div>
          ${s.bug_info ? `<h3 style="margin-top:1rem">Injected bug</h3><p><code>${esc(s.bug_info.rule_id)}</code> ${s.bug_info.fallback ? ui.chip('fallback path', 'warn') : ''}<br><span class="small">${esc(s.bug_info.description)}</span></p>
            ${s.bug_info.find ? `<pre class="diff"><span class="del">- ${esc(s.bug_info.find.trim())}</span>\n<span class="add">+ ${esc(s.bug_info.replace.trim())}</span></pre>` : ''}
            <p class="small muted">Revealed by tests: ${esc(s.bug_info.revealed_by.join(', '))}. Reproducible: rules are tried in a fixed order, no randomness.</p>` : ''}</div></div>
      <div class="grid g2" style="margin-top:1rem"><div class="card"><h2>Code revision history</h2>${revHtml}</div>
        <div class="card"><h2>Integrity log</h2><div class="alerts">${integ.flags.map((f) => `<div class="${f.level === 'warn' ? 'warn' : f.level === 'ok' ? 'ok' : 'info'}">${esc(f.text)}</div>`).join('')}</div>
          <p class="small muted" style="margin-top:.5rem">Pastes: ${integ.pastes} &middot; tab leaves: ${integ.tab_leaves} &middot; away ~${integ.away_seconds}s. Flags are signals for human review, not verdicts.</p>
          <details style="margin-top:.5rem"><summary>Raw event stream (${events.length})</summary><div class="eventlog"><table>${events.map((e) => `<tr><td class="mono">${ui.fmtClock(e.ts)}</td><td>${esc(e.kind)}</td><td class="mono small">${esc(JSON.stringify(e.payload))}</td></tr>`).join('')}</table></div></details></div></div>
      <div class="card" style="margin-top:1rem"><h2>Evaluator review</h2><form id="review"><div class="grid g4">${Object.values(scores.buckets).map((b) => `<div><label>${esc(b.label)} adjustment <span class="muted">(auto ${f1(b.points)}/${b.max})</span></label><input type="number" step="0.5" name="adj_${b.key}" value="${(s.review && s.review.adjustments && s.review.adjustments[b.key]) || 0}"></div>`).join('')}</div>
        <label>Notes (visible in the audit trail)</label><textarea name="notes" rows="3">${esc(s.review ? s.review.notes : '')}</textarea>
        <div class="row" style="margin-top:.7rem"><button class="btn good">Save review</button>${s.review ? `<span class="small muted">Last saved by ${esc(s.review.evaluator)} at ${ui.fmtDt(s.review.ts)}</span>` : ''}</div></form></div>`;
    }
    ui.app().innerHTML = ui.staffShell('cands', `<div class="spread"><div><a href="#/admin/candidates" class="small">&larr; All scorecards</a><h1>${esc(s.candidate_name)} <span class="muted" style="font-weight:400">&middot; ${esc(ch.title)}</span> ${s.synthetic ? ui.chip('synthetic demo data', 'violet') : ''}</h1></div>
      ${scores ? '<button class="btn primary" id="b-export1">&#8681; Export scorecard (Excel)</button>' : ''}</div>${body}`, true);
    const eb = ui.$('b-export1'); if (eb) eb.onclick = () => exportRows(W().allScorecards().filter((r) => r.id === id), `scorecard_${s.candidate_name.replace(/\s+/g, '_')}.xlsx`);
    const rf = ui.$('review');
    if (rf) rf.onsubmit = (e) => { e.preventDefault(); const fd = new FormData(rf), adj = {}; for (const k of Object.keys(scores.buckets)) adj[k] = fd.get('adj_' + k);
      W().saveReview(id, ui.role(), adj, fd.get('notes')); ui.toast("Review saved. Adjustments are bounded to each bucket's range.", 'success'); ui.route(); };
  });

  // ================================================================== analytics
  ui.add(/^admin\/analytics$/, () => {
    if (!ui.requireRole(...STAFF)) return;
    const rows = W().allScorecards(), tech = {};
    for (const r of rows) for (const [k, v] of Object.entries(r.metrics.techniques)) tech[k] = (tech[k] || 0) + v;
    const tot = { used: 0, saved: 0, cost: 0, naive: 0 }; for (const r of rows) { tot.used += r.metrics.used; tot.saved += r.metrics.saved; tot.cost += r.metrics.cost; tot.naive += r.metrics.cost_naive; }
    const pts = rows.map((r) => ({ x: r.metrics.pct, y: r.effective_total, label: r.candidate_name }));
    const bars = rows.map((r) => ({ label: r.candidate_name.split(' ')[0], a: r.metrics.used_in, b: r.metrics.used_out, budget: r.token_budget, text: `${r.metrics.used} (${Math.round(r.metrics.pct)}%)` }));
    const html = `<div class="spread"><h1>Token &amp; cost analytics</h1><button class="btn primary" id="b-export">&#8681; Export to Excel</button></div>
      <div class="grid g4" style="margin:1rem 0"><div class="card kpi"><div class="v">${ui.num(tot.used)}</div><div class="l">tokens consumed (all candidates)</div></div><div class="card kpi"><div class="v">${ui.num(tot.saved)}</div><div class="l">input tokens avoided by the optimizer</div></div>
        <div class="card kpi"><div class="v">$${tot.cost.toFixed(4)}</div><div class="l">est. spend (illustrative prices)</div></div><div class="card kpi"><div class="v">$${tot.naive.toFixed(4)}</div><div class="l">est. spend without optimization</div></div></div>
      <div class="grid g2"><div class="card"><h2>Correctness vs AI-usage efficiency</h2><p class="small muted">Top-left is best: high score with little of the budget used. Green zone = score &ge; 70 and &le; 60% of budget.</p>${QB.charts.scatter(pts)}</div>
        <div class="card"><h2>Token consumption per candidate</h2><p class="small muted"><span style="color:#2b7de9">&#9632;</span> input &nbsp;<span style="color:#e8833a">&#9632;</span> output &nbsp;<span style="color:#d9534f">|</span> budget</p>${QB.charts.hbars(bars, Math.max(1, ...bars.map((b) => b.budget)))}</div></div>
      <div class="grid g2" style="margin-top:1rem"><div class="card"><h2>Which context-reduction techniques saved the most?</h2><table>${Object.entries(tech).sort((a, b) => b[1] - a[1]).map(([k, v]) => `<tr><td>${esc(k)}</td><td class="num"><b>${ui.num(v)}</b></td></tr>`).join('')}</table>
        <p class="small muted">Savings are measured against a naive baseline: verbose system prompt, full transcript replay and full test output on every call.</p></div>
        <div class="card"><h2>Efficiency table</h2><div class="scroll"><table><tr><th>Candidate</th><th class="num">Score</th><th class="num">Tokens</th><th class="num">Score / 1K tok</th><th class="num">To first green</th><th>Profile</th></tr>
        ${rows.map((r) => `<tr><td><a href="#/admin/session/${r.id}">${esc(r.candidate_name)}</a></td><td class="num">${f1(r.effective_total)}</td><td class="num">${r.metrics.used}</td><td class="num">${r.metrics.score_per_1k}</td><td class="num">${r.metrics.tokens_to_green || '-'}</td><td>${esc(r.metrics.quadrant)}</td></tr>`).join('')}</table></div></div></div>`;
    ui.app().innerHTML = ui.staffShell('analytics', html);
    ui.$('b-export').onclick = () => exportRows(rows, 'qbuild_ai_scorecards.xlsx');
  });
})();
