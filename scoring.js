/* Explainable scoring (out of 100), prompt-quality rubric and controlled bug injection.
   Every criterion carries points, a maximum and an evidence sentence - the scorecard displays them verbatim. */
(function () {
  const QB = (window.QB = window.QB || {});
  const T = () => QB.tokens;
  const re = (s, f) => new RegExp(s, f || 'i');
  const VERB = /\b(write|implement|create|build|generate|code|make|define|develop|need|give me)\b/i;
  const EXAMPLE_WORDS = /e\.g\.|for example|for instance|example|such as|->|=>|→|input:|output:/i;
  const LABELS = { clarity: 'Task clarity', io_spec: 'Input / output specification', coverage: 'Requirement & edge-case coverage',
    examples: 'Concrete examples', concise: 'Conciseness (token efficiency)' };
  const r1 = (n) => Math.round(n * 100) / 100;

  // ------------------------------------------------------------------ prompt quality
  function scoreUnion(texts, ch, budget, w, includeConcise) {
    const text = texts.filter(Boolean).join('\n'), low = text.toLowerCase(), spec = ch.quality_spec, fn = ch.function_name.toLowerCase();
    const crit = [];
    // clarity
    {
      const m = w.clarity, verb = VERB.test(low), fnExact = low.includes(fn) || low.includes(ch.function_name.replace(/([A-Z])/g, ' $1').toLowerCase().trim()),
        fnWord = /\bfunction\b|\bmethod\b/.test(low), topic = re(spec.topic).test(low);
      const pts = 0.25 * m * verb + (fnExact ? 0.375 * m : fnWord ? 0.19 * m : 0) + 0.375 * m * topic;
      crit.push(['clarity', pts, m, [`action verb ${verb ? 'found' : 'missing'}`,
        `function name \`${ch.function_name}\` ${fnExact ? 'named' : fnWord ? 'mentioned generically' : 'not mentioned'}`,
        `task topic ${topic ? 'identified' : 'not identified'}`].join('; ')]);
    }
    // io
    {
      const m = w.io_spec, ins = (spec.inputs || []).map((p) => re(p).test(low)), outs = (spec.outputs || []).map((p) => re(p).test(low));
      const f = (a) => (a.length ? a.filter(Boolean).length / a.length : 0);
      crit.push(['io_spec', 0.5 * m * f(ins) + 0.5 * m * f(outs), m,
        `inputs described ${ins.filter(Boolean).length}/${ins.length}; return value described ${outs.filter(Boolean).length}/${outs.length}`]);
    }
    // coverage
    {
      const m = w.coverage, hit = spec.groups.filter((g) => re(g.regex).test(low)), miss = spec.groups.filter((g) => !hit.includes(g));
      let ev = `covered ${hit.length}/${spec.groups.length} requirement areas`;
      if (hit.length) ev += ' (' + hit.map((g) => g.label).join(', ') + ')';
      if (miss.length) ev += '; not mentioned: ' + miss.map((g) => g.label).join(', ');
      crit.push(['coverage', spec.groups.length ? (m * hit.length) / spec.groups.length : 0, m, ev]);
    }
    // examples
    {
      const m = w.examples;
      const call = new RegExp(`${fn}\\s*\\([\\s\\S]{0,60}?\\)\\s*(?:->|=>|==|=|returns?|gives?|should|is\\b|→|:)`, 'i').test(low) ||
        /\w+\([\s\S]{0,60}?\)\s*(?:->|=>|==|returns?|gives?|should)/i.test(low);
      if (call) crit.push(['examples', m, m, 'includes a concrete call with its expected result']);
      else if (EXAMPLE_WORDS.test(low)) crit.push(['examples', 0.5 * m, m, 'mentions an example but without a concrete call/result pair']);
      else crit.push(['examples', 0, m, 'no examples given']);
    }
    const corePts = crit.reduce((a, c) => a + c[1], 0), coreMax = crit.reduce((a, c) => a + c[2], 0);
    if (includeConcise) {
      const m = w.concise, parts = texts.filter(Boolean), total = parts.reduce((a, t) => a + T().estimateTokens(t), 0);
      const ideal = spec.ideal_tokens || 120, limit = Math.max(0.35 * budget, 200);
      const lenFactor = total <= ideal ? 1 : Math.max(0, 1 - (total - ideal) / Math.max(1, limit - ideal));
      const known = new Set(); let rep = 0;
      for (const t of parts) for (const s of T().splitSentences(t)) { if (T().isDup(s, known)) rep += T().estimateTokens(s); known.add(T().keyOf(s)); }
      const repRatio = total ? rep / total : 0, frac = Math.max(0, lenFactor - 0.5 * Math.min(1, repRatio * 1.5));
      crit.push(['concise', m * frac, m, `${total} prompt tokens across ${parts.length} prompt(s) (ideal <= ${ideal}); ${Math.round(repRatio * 100)}% repeated content`]);
    }
    const items = crit.map(([key, p, m, e]) => ({ key, label: LABELS[key], points: r1(p), max: m, evidence: e }));
    return { criteria: items, points: r1(items.reduce((a, i) => a + i.points, 0)), max: items.reduce((a, i) => a + i.max, 0),
      core_fraction: Math.round((coreMax ? corePts / coreMax : 0) * 1000) / 1000 };
  }

  function scorePromptQuality(texts, ch, budget, weights, includeConcise) {
    texts = texts.filter((t) => t && t.trim());
    if (includeConcise === undefined) includeConcise = true;
    if (!texts.length) return scoreUnion([], ch, budget, weights, includeConcise);
    if (!includeConcise) return scoreUnion(texts, ch, budget, weights, false);
    const series = texts.map((_, i) => scoreUnion(texts.slice(0, i + 1), ch, budget, weights, false));
    const final = scoreUnion(texts, ch, budget, weights, true), n = series.length;
    const items = final.criteria.map((item) => {
      if (item.key === 'concise') return item;
      const per = series.map((s) => s.criteria.find((c) => c.key === item.key).points), avg = per.reduce((a, b) => a + b, 0) / n;
      let ev = item.evidence;
      if (n > 1) ev += `. Judged per prompt in context (points ${per.map((p) => p.toFixed(1)).join(' -> ')}); average ${avg.toFixed(1)}/${item.max}`;
      return { ...item, points: r1(avg), evidence: ev };
    });
    return { criteria: items, points: r1(items.reduce((a, i) => a + i.points, 0)), max: items.reduce((a, i) => a + i.max, 0), core_fraction: final.core_fraction };
  }

  // ------------------------------------------------------------------ buckets
  const ratioOf = (run, which) => {
    if (!run) return 0;
    if (which === 'public') return run.public_total ? run.public_passed / run.public_total : 0;
    if (which === 'hidden') return run.hidden_total ? run.hidden_passed / run.hidden_total : 0;
    const t = run.public_total + run.hidden_total;
    return t ? (run.public_passed + run.hidden_passed) / t : 0;
  };
  const bucket = (key, label, max, criteria, summary) => ({ key, label, max, points: Math.min(r1(criteria.reduce((a, c) => a + c.points, 0)), max), criteria, summary });

  function computeScores(ch, sess, calls, runs) {
    const rub = ch.rubric, gen = calls.filter((c) => c.phase === 'generate'), genRuns = runs.filter((r) => r.phase === 'generate'), notes = [];
    // Prompt Quality
    const pq = rub.prompt_quality;
    let pqB;
    if (gen.length) {
      const q = scorePromptQuality(gen.map((c) => c.user_prompt), ch, sess.token_budget, pq.criteria, true);
      pqB = bucket('prompt_quality', 'Prompt Quality', pq.max, q.criteria, `Each of the ${gen.length} prompt(s) judged in conversation context, then averaged.`);
    } else pqB = bucket('prompt_quality', 'Prompt Quality', pq.max, [{ key: 'none', label: 'No prompts', points: 0, max: pq.max, evidence: 'The candidate never prompted the AI assistant.' }], 'No prompts submitted.');
    // Prompt Improvement
    const pi = rub.prompt_improvement, first = genRuns[0], last = genRuns[genRuns.length - 1], p1 = ratioOf(first), pf = ratioOf(last);
    const fr = gen.filter((c) => c.quality).map((c) => c.quality.core_fraction), items = [];
    let qp, ev;
    if (fr.length) {
      const f1 = fr[0], ff = fr[fr.length - 1];
      if (f1 >= 0.85) [qp, ev] = [pi.quality_gain, `First prompt already covered ${Math.round(f1 * 100)}% of the rubric - no improvement needed.`];
      else if (fr.length === 1) [qp, ev] = [0, `Only one prompt (${Math.round(f1 * 100)}% rubric coverage); never refined it.`];
      else { const g = Math.min(1, (ff - f1) / Math.max(1e-6, 0.85 - f1)); [qp, ev] = [pi.quality_gain * Math.max(0, g), `Specification coverage rose from ${Math.round(f1 * 100)}% to ${Math.round(ff * 100)}%.`]; }
    } else [qp, ev] = [0, 'No prompts to compare.'];
    items.push({ key: 'quality_gain', label: 'Specification improved across prompts', points: r1(qp), max: pi.quality_gain, evidence: ev });
    let tp;
    if (!first) [tp, ev] = [0, 'No test runs recorded.'];
    else if (p1 >= 1) [tp, ev] = [pi.test_gain, 'First generated code already passed every test.'];
    else if (genRuns.length === 1) [tp, ev] = [0, `Single run at ${Math.round(p1 * 100)}% pass rate; no iteration to improve it.`];
    else { const g = Math.max(0, Math.min(1, (pf - p1) / (1 - p1))); [tp, ev] = [pi.test_gain * g, `Pass rate moved from ${Math.round(p1 * 100)}% to ${Math.round(pf * 100)}% over ${genRuns.length} runs.`]; }
    items.push({ key: 'test_gain', label: 'Test pass-rate improved', points: r1(tp), max: pi.test_gain, evidence: ev });
    const piB = bucket('prompt_improvement', 'Prompt Improvement', pi.max, items, `${gen.length} generation prompt(s), ${genRuns.length} test run(s).`);
    // Test Cases
    const tc = rub.test_cases, pw = tc.public_weight;
    let tcItems;
    if (last) tcItems = [
      { key: 'public', label: 'Public tests', points: r1(tc.max * pw * ratioOf(last, 'public')), max: r1(tc.max * pw), evidence: `${last.public_passed}/${last.public_total} public tests passed` },
      { key: 'hidden', label: 'Hidden tests', points: r1(tc.max * (1 - pw) * ratioOf(last, 'hidden')), max: r1(tc.max * (1 - pw)), evidence: `${last.hidden_passed}/${last.hidden_total} hidden tests passed` }];
    else tcItems = [{ key: 'none', label: 'No test run', points: 0, max: tc.max, evidence: 'Tests were never run.' }];
    const tcB = bucket('test_cases', 'Test Cases', tc.max, tcItems, 'Evaluated on the code at the end of the generate phase.');
    // Debug Test Cases
    const dt = rub.debug_test_cases, bug = sess.bug_info, dRuns = runs.filter((r) => r.phase === 'debug' && r.trigger !== 'bug');
    let dItems, dSummary;
    if (!bug) { dItems = [{ key: 'none', label: 'Debug phase', points: 0, max: dt.max, evidence: 'A bug was never injected because the initial solution was not accepted before the session ended.' }]; dSummary = 'Debug phase not reached.'; }
    else {
      const fin = dRuns[dRuns.length - 1];
      if (!fin) dItems = [{ key: 'none', label: 'Debug submission', points: 0, max: dt.max, evidence: 'The bug was injected but no fixed version was run or submitted.' }];
      else {
        const byId = Object.fromEntries(fin.results.map((r) => [r.id, r])), rev = bug.revealed_by.map((i) => byId[i]).filter(Boolean), rp = rev.filter((r) => r.passed).length, w = dt.bug_tests_weight;
        dItems = [
          { key: 'bug_tests', label: 'Bug-revealing tests', points: r1(dt.max * w * (rev.length ? rp / rev.length : 0)), max: r1(dt.max * w), evidence: `${rp}/${rev.length} bug-revealing tests now pass` },
          { key: 'suite', label: 'Full suite (no regressions)', points: r1(dt.max * (1 - w) * ratioOf(fin)), max: r1(dt.max * (1 - w)),
            evidence: `${fin.public_passed + fin.hidden_passed}/${fin.public_total + fin.hidden_total} tests pass overall` }];
      }
      dSummary = `Injected bug \`${bug.rule_id}\`${bug.fallback ? ' (fallback)' : ''}; ${dRuns.length} debug run(s).`;
    }
    const dtB = bucket('debug_test_cases', 'Debug Test Cases', dt.max, dItems, dSummary);
    const buckets = [pqB, piB, tcB, dtB], total = r1(buckets.reduce((a, b) => a + b.points, 0));
    if (!gen.length) notes.push('No AI prompts were submitted.');
    if (bug && bug.fallback) notes.push('Bug injection used the fallback code path (candidate code did not match any mutation rule).');
    return { buckets: Object.fromEntries(buckets.map((b) => [b.key, b])), total: Math.round(total * 10) / 10, max: 100, notes };
  }

  function applyReview(scores, review) {
    const adj = (review && review.adjustments) || {}, eff = {}; let total = 0;
    for (const [k, b] of Object.entries(scores.buckets)) { const v = Math.max(0, Math.min(b.max, b.points + (parseFloat(adj[k]) || 0))); eff[k] = r1(v); total += v; }
    return { buckets: eff, total: Math.round(total * 10) / 10, adjusted: Object.values(adj).some((v) => parseFloat(v)) };
  }

  // ------------------------------------------------------------------ bug injection
  async function injectBug(code, spec, run) {
    const attempts = [];
    for (const rule of spec.rules) {
      if (!code.includes(rule.find)) { attempts.push({ rule: rule.id, applied: false, reason: 'pattern not present in code' }); continue; }
      const mutated = code.replace(rule.find, () => rule.replace), res = await run(mutated);
      const failing = new Set(res.results.filter((r) => !r.passed).map((r) => r.id));
      const revealed = spec.revealing_tests.filter((t) => failing.has(t)).sort();
      const visible = res.results.some((r) => r.public && !r.passed);
      if (revealed.length && visible) { attempts.push({ rule: rule.id, applied: true });
        return { rule_id: rule.id, description: rule.description, fallback: false, find: rule.find, replace: rule.replace, code: mutated, revealed_by: revealed, attempts }; }
      attempts.push({ rule: rule.id, applied: false, reason: 'bug not observable by tests' });
    }
    // fallback: reveal only the designated tests the fallback code actually fails
    const fb = await run(spec.fallback_code), fbFail = new Set(fb.results.filter((r) => !r.passed).map((r) => r.id));
    return { rule_id: 'fallback', description: 'Fallback: reference solution with the known bug applied.', fallback: true, find: null, replace: null,
      code: spec.fallback_code, revealed_by: spec.revealing_tests.filter((t) => fbFail.has(t)), attempts };
  }

  QB.scoring = { scorePromptQuality, computeScores, applyReview, injectBug };
})();
