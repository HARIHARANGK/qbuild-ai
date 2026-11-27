/* Token optimization engine: estimation, context reduction, live meter, prompt hints.
   Savings are measured against a NAIVE baseline (verbose system prompt + full transcript replay + full test output).
   The baseline is hypothetical by design; the optimized figure is what is actually sent and billed. */
(function () {
  const QB = (window.QB = window.QB || {});

  const SYSTEM_COMPACT = 'Coding assistant. Language: JavaScript. Reply with one fenced code block, then at most two sentences stating assumptions. No tests, no extra prose.';
  const SYSTEM_VERBOSE =
    'You are an expert AI pair-programming assistant embedded in a coding assessment platform. Always write clean, well-documented, ' +
    'production-quality code with comments and JSDoc. First explain your reasoning step by step, then provide the full code in a fenced block, ' +
    'then provide usage examples and unit tests, and finally summarise what you did and why. Remember every earlier message in this conversation ' +
    'and take all of it into account.';
  const FILLER = [
    /\b(?:could|can|would|will) you (?:please |kindly )?/gi, /\bi (?:would like|want|need) you to\b/gi, /\bplease\b/gi, /\bkindly\b/gi,
    /\bthank(?:s| you)(?: in advance| a lot| so much)?\b[.!]*/gi, /\bbasically\b/gi, /\bactually\b/gi, /\bjust\b/gi, /\bi think\b/gi,
    /\bif possible\b/gi, /\bhi there\b/gi, /\bgood (?:morning|afternoon|evening)\b[,.!]*/gi,
  ];
  const CAP_NORMAL = 160, CAP_LOW = 80, CAP_CRITICAL = 40;

  function estimateTokens(text) {
    if (!text) return 0;
    const pieces = (text.match(/\w+|[^\w\s]/g) || []).length;
    return Math.max(1, Math.round((text.length / 4 + pieces) / 2));
  }
  const splitSentences = (t) => (t || '').split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter(Boolean);
  const keyOf = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

  function stripFiller(text) {
    let out = text;
    for (const p of FILLER) out = out.replace(p, '');
    out = out.replace(/[ \t]{2,}/g, ' ').replace(/\s+([,.;:!?])/g, '$1');
    return out.replace(/^[ ,;]+|[ ,;]+$/g, '');
  }

  // Ratcliff/Obershelp similarity (what Python's difflib.SequenceMatcher.ratio computes)
  function matchCount(a, b) {
    if (!a.length || !b.length) return 0;
    let best = 0, ai = 0, bj = 0, prev = new Array(b.length + 1).fill(0);
    for (let i = 1; i <= a.length; i++) {
      const cur = new Array(b.length + 1).fill(0);
      for (let j = 1; j <= b.length; j++) {
        if (a[i - 1] === b[j - 1]) { cur[j] = prev[j - 1] + 1; if (cur[j] > best) { best = cur[j]; ai = i; bj = j; } }
      }
      prev = cur;
    }
    if (!best) return 0;
    return best + matchCount(a.slice(0, ai - best), b.slice(0, bj - best)) + matchCount(a.slice(ai), b.slice(bj));
  }
  const ratio = (a, b) => (a.length + b.length ? (2 * matchCount(a, b)) / (a.length + b.length) : 1);

  function isDup(sentence, known) {
    const k = keyOf(sentence);
    if (k.split(' ').filter(Boolean).length < 3) return false;
    if (known.has(k)) return true;
    for (const o of known) if (ratio(k, o) >= 0.9) return true;
    return false;
  }

  function elidePastedCode(prompt, current) {
    if (!current.trim()) return [prompt, false];
    let changed = false;
    const out = prompt.replace(/```[a-zA-Z]*\n?([\s\S]*?)```/g, (m, body) => {
      if (ratio(body.trim(), current.trim()) >= 0.85) { changed = true; return '(current code attached)'; }
      return m;
    });
    return [out, changed];
  }

  function summarizeHistory(prevPrompts, cap) {
    const seen = new Set(), sentences = [];
    for (const p of prevPrompts) {
      for (const s of splitSentences(stripFiller(p))) {
        const k = keyOf(s);
        if (k && !seen.has(k) && !s.startsWith('```')) { seen.add(k); sentences.push(s.replace(/\.$/, '')); }
      }
    }
    while (sentences.length && estimateTokens('Earlier requirements: ' + sentences.join('; ')) > cap) sentences.shift();
    return [sentences.length ? 'Earlier requirements: ' + sentences.join('; ') : '', sentences];
  }

  function failureLines(results, fn, limit, width) {
    let lines = results.filter((r) => !r.passed).map((r) => {
      const got = r.error || r.got;
      const line = `${fn}(${(r.args || []).map((a) => JSON.stringify(a)).join(', ')}) expected ${JSON.stringify(r.expected)}, got ${got}`;
      return width ? line.slice(0, width) : line;
    });
    return limit ? lines.slice(0, limit) : lines;
  }

  function buildContext(o) {
    const { functionName, prevCalls, userPrompt, phase, budgetRemaining } = o;
    const code = o.code || '', firstCall = prevCalls.length === 0;
    let cap = CAP_NORMAL;
    if (budgetRemaining != null) cap = budgetRemaining < 400 ? CAP_CRITICAL : budgetRemaining < 900 ? CAP_LOW : CAP_NORMAL;

    const raw = userPrompt.trim();
    const afterFiller = stripFiller(raw);
    const [summaryText, summarySentences] = summarizeHistory(prevCalls.map((c) => c.user_prompt), cap);
    const known = new Set(summarySentences.map(keyOf));
    let kept = [], removed = [];
    for (const s of splitSentences(afterFiller)) { (isDup(s, known) ? removed : kept).push(s); known.add(keyOf(s)); }
    const afterDedupe = kept.length ? kept.join(' ') : afterFiller;
    if (!kept.length) removed = [];
    const [afterElide, elided] = elidePastedCode(afterDedupe, code);
    const cleaned = afterElide.trim() || raw;

    const includeCode = !!code.trim() && (!firstCall || phase === 'debug');
    const codeBlock = includeCode ? 'Current code:\n```javascript\n' + code.trim() + '\n```' : '';
    const fails = failureLines(o.lastPublicResults || [], functionName);
    const showFailures = fails.length > 0 && (!firstCall || phase === 'debug');
    const digest = showFailures ? 'Failing tests: ' + failureLines(o.lastPublicResults, functionName, 3, 140).join(' | ') : '';
    const fullFailures = showFailures ? 'Test output:\n' + fails.join('\n') : '';
    const transcript = prevCalls.map((c) => `User: ${c.user_prompt}\nAssistant: ${c.response_text || ''}`).join('\n');

    const sent = { system: estimateTokens(SYSTEM_COMPACT), history: estimateTokens(summaryText), code: estimateTokens(codeBlock),
      failures: estimateTokens(digest), prompt: estimateTokens('Task: ' + cleaned) };
    const naive = { system: estimateTokens(SYSTEM_VERBOSE), history: estimateTokens(transcript), code: estimateTokens(codeBlock),
      failures: estimateTokens(fullFailures), prompt: estimateTokens('Task: ' + raw) };
    const sum = (o2) => Object.values(o2).reduce((a, b) => a + b, 0);
    const tRaw = estimateTokens(raw), tF = estimateTokens(afterFiller), tD = estimateTokens(afterDedupe), tE = estimateTokens(afterElide);
    const techniques = [
      ['system_reuse', 'Reusable compact system instruction', naive.system - sent.system],
      ['rolling_summary', 'Rolling summary instead of replaying the transcript', naive.history - sent.history],
      ['failure_digest', 'Top-3 failure digest instead of full test output', naive.failures - sent.failures],
      ['filler_stripping', 'Filler words removed from your prompt', tRaw - tF],
      ['dedupe_repeats', 'Sentences the assistant already has were not re-sent', tF - tD],
      ['code_elision', 'Pasted code replaced by the auto-attached editor code', tD - tE],
    ].filter((t) => t[2] > 0).map(([id, label, saved]) => ({ id, label, saved }));

    return {
      system: SYSTEM_COMPACT, summary: summaryText, code_block: codeBlock, failure_block: digest, user: cleaned, cleaned_prompt: cleaned,
      sent_text: [summaryText, codeBlock, digest, 'Task: ' + cleaned].filter(Boolean).join('\n\n'),
      components: sent, tokens_sent: sum(sent), tokens_naive: sum(naive), tokens_raw: tRaw, techniques,
      removed_sentences: removed, elided_code: elided, summary_cap: cap,
    };
  }

  const callCost = (c) => (c.tokens_in_sent || 0) + (c.tokens_out || 0);

  function meter(budget, calls) {
    const costs = calls.map(callCost), used = costs.reduce((a, b) => a + b, 0), remaining = Math.max(0, budget - used);
    const pct = budget ? (used / budget) * 100 : 0;
    const level = pct >= 100 ? 'exhausted' : pct >= 90 ? 'danger' : pct >= 70 ? 'warn' : 'ok';
    const avg = costs.length ? used / costs.length : 0;
    const saved = calls.reduce((a, c) => a + Math.max(0, (c.tokens_naive || 0) - (c.tokens_in_sent || 0)), 0);
    const warnings = [], tips = [];
    if (level === 'exhausted') warnings.push({ level: 'danger', text: 'Token budget exhausted - the AI assistant is locked. You can still edit and run tests.' });
    else if (level === 'danger') warnings.push({ level: 'danger', text: `Only ${remaining} tokens left (~${avg ? Math.floor(remaining / avg) : 0} requests). Make every prompt count.` });
    else if (level === 'warn') warnings.push({ level: 'warn', text: `${Math.round(pct)}% of your budget is used. Be specific and avoid re-explaining.` });
    if (costs.length) {
      const last = costs[costs.length - 1], prior = costs.slice(0, -1), priorAvg = prior.length ? prior.reduce((a, b) => a + b, 0) / prior.length : 0;
      if (budget && last > 0.25 * budget) warnings.push({ level: 'warn', text: `High-consumption request: your last call used ${last} tokens (${Math.round((last / budget) * 100)}% of the budget).` });
      else if (priorAvg && last > 2 * priorAvg && last > 150) warnings.push({ level: 'warn', text: `Your last call cost ${(last / priorAvg).toFixed(1)}x your average (${last} vs ~${Math.round(priorAvg)}).` });
      if (costs.length >= 3 && costs[costs.length - 1] > costs[costs.length - 2] && costs[costs.length - 2] > costs[costs.length - 3]) warnings.push({ level: 'info', text: 'Usage is trending up - each request costs more than the previous one.' });
      const lc = calls[calls.length - 1];
      if ((lc.tokens_out || 0) > 0.7 * last && last > 120) tips.push("Most of the last call was the assistant's reply. Ask for 'code only, no explanation' to cut output tokens.");
      if ((lc.tokens_in_raw || 0) > 0.6 * last && (lc.tokens_in_raw || 0) > 120) tips.push('Your own prompt was the main cost. State requirements once, in short sentences.');
      const techs = Object.fromEntries((lc.techniques || []).map((t) => [t.id, t.saved]));
      if (techs.dedupe_repeats) tips.push(`${techs.dedupe_repeats} tokens of repeated context were removed. The assistant already remembers earlier requirements - only send what is new.`);
      if (techs.code_elision) tips.push('You pasted code that is already attached automatically - skip pasting it next time.');
      if ((techs.filler_stripping || 0) >= 3) tips.push("Polite filler ('please', 'could you', 'thanks') costs tokens but adds no information.");
    }
    if (!tips.length && !costs.length) tips.push('Describe the function, inputs/outputs and tricky cases in one compact prompt - fewer round-trips cost fewer tokens.');
    return { budget, used, remaining, pct: Math.round(pct * 10) / 10, level, calls: costs.length, avg_per_call: Math.round(avg * 10) / 10, trend: costs, saved,
      est_calls_left: avg ? Math.floor(remaining / avg) : null, warnings, tips: tips.slice(0, 3) };
  }

  function promptHints(draft, o) {
    draft = draft || '';
    const est = estimateTokens(draft);
    if (!draft.trim()) return { est_tokens: 0, pct_of_remaining: 0, hints: [], compressed: '', compressed_tokens: 0 };
    const hints = [], remaining = o.remaining;
    const pctRem = remaining ? (est / remaining) * 100 : 100;
    if (remaining && est > 0.2 * remaining) hints.push({ level: 'warn', text: `This prompt alone is ~${est} tokens (${Math.round(pctRem)}% of what you have left).` });
    const cleaned = stripFiller(draft), fillerSaved = estimateTokens(draft) - estimateTokens(cleaned);
    if (fillerSaved >= 2) hints.push({ level: 'info', text: `Filler phrases could be dropped (~${fillerSaved} tokens).` });
    const [, prevSentences] = summarizeHistory(o.prevPrompts, CAP_NORMAL);
    const known = new Set(prevSentences.map(keyOf)), kept = [], dup = [];
    for (const s of splitSentences(cleaned)) (isDup(s, known) ? dup : kept).push(s);
    if (dup.length) hints.push({ level: 'warn', text: `${dup.length} sentence(s) repeat earlier prompts (~${dup.reduce((a, s) => a + estimateTokens(s), 0)} tokens). The assistant keeps a summary - only send what changed.` });
    const [, elided] = elidePastedCode(cleaned, o.code || '');
    if (elided) hints.push({ level: 'warn', text: 'You pasted the code that is already attached automatically - remove it.' });
    else if (draft.includes('```') && est > 150) hints.push({ level: 'info', text: 'Large code blocks are expensive. Quote only the function or lines that matter.' });
    if (o.prevPrompts.length && /\b(expected|got)\b[\s\S]*\b(expected|got)\b/i.test(draft)) hints.push({ level: 'info', text: "Failing tests are attached automatically - you don't need to paste them." });
    if (est > 250) hints.push({ level: 'warn', text: 'Long prompt. Try one sentence for the goal, one for inputs/outputs, one for edge cases.' });
    if (!/code only|only (the )?code|no (explanation|prose|comments)/i.test(draft) && est > 60) hints.push({ level: 'tip', text: "Add 'code only' to keep the reply short - replies are billed too." });
    const compressed = kept.length ? kept.join(' ') : cleaned, ct = estimateTokens(compressed);
    return { est_tokens: est, pct_of_remaining: Math.round(pctRem * 10) / 10, hints: hints.slice(0, 4), compressed: ct < est ? compressed : '', compressed_tokens: ct };
  }

  QB.tokens = { SYSTEM_COMPACT, SYSTEM_VERBOSE, estimateTokens, stripFiller, splitSentences, keyOf, isDup, ratio, elidePastedCode, summarizeHistory,
    buildContext, callCost, meter, promptHints };
})();
