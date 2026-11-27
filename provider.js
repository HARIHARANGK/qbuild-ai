/* AI provider layer.
   MockProvider  - deterministic offline "assistant simulator". Literal-minded: each behaviour is only implemented if the
                   conversation asked for it, and the reply states the assumptions it made.
   GeminiProvider - real model via the Generative Language REST API using fetch (optional; key stays in this browser). */
(function () {
  const QB = (window.QB = window.QB || {});

  // ------------------------------------------------------------------ code templates for the simulator
  function renderBrackets(f) {
    const pairs = f.types ? "{ ')': '(', ']': '[', '}': '{' }" : "{ ')': '(' }";
    const L = ['function isBalanced(s) {', `  const pairs = ${pairs};`];
    if (!f.empty) L.push('  if (s.length === 0) {', '    return false;', '  }');
    if (f.order) {
      L.push('  const open = new Set(Object.values(pairs));', '  const stack = [];', '  for (const ch of s) {', '    if (open.has(ch)) {',
        '      stack.push(ch);', '    } else if (ch in pairs) {', '      if (stack.length === 0 || stack.pop() !== pairs[ch]) {',
        '        return false;', '      }');
      if (!f.others) L.push('    } else {', '      return false;', '    }'); else L.push('    }');
      L.push('  }', '  return stack.length === 0;');
    } else {
      if (!f.others) L.push('  const allowed = new Set([...Object.keys(pairs), ...Object.values(pairs)]);', '  if ([...s].some((ch) => !allowed.has(ch))) {', '    return false;', '  }');
      L.push('  const count = (c) => [...s].filter((x) => x === c).length;', '  return Object.entries(pairs).every(([c, o]) => count(o) === count(c));');
    }
    L.push('}');
    return L.join('\n') + '\n';
  }

  function renderTopWords(f) {
    const base = 'text' + (f.case ? '.toLowerCase()' : '');
    let words;
    if (!f.punct) words = `${base}.split(/\\s+/).filter(Boolean)`;
    else if (f.digits) words = `${base}.match(${f.case ? '/[a-z]+/g' : '/[A-Za-z]+/g'}) || []`;
    else words = `${base}.match(/\\w+/g) || []`;
    const L = ['function topWords(text, n) {', `  const words = ${words};`, '  const counts = new Map();', '  for (const w of words) {',
      '    counts.set(w, (counts.get(w) || 0) + 1);', '  }'];
    L.push(f.ties ? '  const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));'
      : '  const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1]);');
    L.push('  return ranked.slice(0, n).map(([w]) => w);', '}');
    return L.join('\n') + '\n';
  }

  function renderIntervals(f) {
    const L = ['function mergeIntervals(intervals) {'];
    if (f.empty) L.push('  if (intervals.length === 0) {', '    return [];', '  }');
    L.push(f.sort ? '  const ordered = [...intervals].sort((a, b) => a[0] - b[0]);' : '  const ordered = [...intervals];');
    L.push('  const merged = [[...ordered[0]]];', '  for (const [start, end] of ordered.slice(1)) {', '    const last = merged[merged.length - 1];',
      `    if (start ${f.touch ? '<=' : '<'} last[1]) {`);
    L.push(f.contain ? '      last[1] = Math.max(last[1], end);' : '      last[1] = end;');
    L.push('    } else {', '      merged.push([start, end]);', '    }', '  }', '  return merged;', '}');
    return L.join('\n') + '\n';
  }

  function renderRoman(f) {
    const vals = f.symbols ? '{ I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 }' : '{ I: 1, V: 5, X: 10, L: 50, C: 100 }';
    const L = ['function romanToInt(s) {', `  const values = ${vals};`];
    const expr = 's' + (f.strip ? '.trim()' : '') + (f.lower ? '.toUpperCase()' : '');
    if (expr !== 's') L.push(`  s = ${expr};`);
    L.push('  let total = 0;');
    if (f.subtractive) {
      L.push('  for (let i = 0; i < s.length; i++) {', '    const v = values[s[i]];', '    if (i + 1 < s.length && v < values[s[i + 1]]) {',
        '      total -= v;', '    } else {', '      total += v;', '    }', '  }');
    } else {
      L.push('  for (let i = 0; i < s.length; i++) {', '    total += values[s[i]];', '  }');
    }
    L.push('  return total;', '}');
    return L.join('\n') + '\n';
  }

  const RENDERERS = { brackets: renderBrackets, topwords: renderTopWords, intervals: renderIntervals, roman: renderRoman };

  function extractCode(text) {
    const m = /```(?:javascript|js|typescript)?[ \t]*\n([\s\S]*?)```/.exec(text || '');
    return m ? m[1].replace(/\s+$/, '') + '\n' : null;
  }
  const norm = (s) => String(s).replace(/[\s'"]/g, '');

  class ProviderError extends Error {}

  const MockProvider = {
    name: 'offline-sim', label: 'Offline assistant simulator',
    async generate(ctx) {
      const text = ctx.phase === 'debug' ? this._debug(ctx) : this._generate(ctx);
      return { text, tokensIn: null, tokensOut: null, provider: this.name };
    },
    _generate(ctx) {
      const spec = ctx.quality_spec, req = ctx.requirements_text.toLowerCase();
      if (!(new RegExp(spec.topic, 'i').test(req) || req.includes(ctx.function_name.toLowerCase()))) {
        return "I'm not sure what to build yet. Which function should I write, what does it take, and what should it return?";
      }
      const flags = {};
      for (const g of spec.groups) flags[g.key] = new RegExp(g.regex, 'i').test(req);
      const renderer = RENDERERS[ctx.mock_key];
      const code = renderer ? renderer(flags)
        : (Object.values(flags).filter(Boolean).length >= Math.max(1, Math.floor(Object.keys(flags).length / 2)) ? ctx.reference_solution : null);
      if (!code) return 'I need more detail about the expected behaviour before writing this.';
      const missing = spec.groups.filter((g) => !flags[g.key]).map((g) => g.assumption);
      const note = missing.length ? 'Assumptions made: ' + missing.slice(0, 2).join(' ') : 'Implemented every requirement given.';
      return '```javascript\n' + code + '```\n' + note;
    },
    _debug(ctx) {
      const bug = ctx.bug_info || {}, code = ctx.code, prompt = ctx.user_prompt;
      const targeted = (ctx.fix_signals || []).some((p) => new RegExp(p, 'i').test(prompt));
      const literal = (ctx.failing_literals || []).some((l) => norm(l).length >= 3 && norm(prompt).includes(norm(l)));
      if (targeted || literal) {
        const fixed = bug.replace && code.includes(bug.replace) ? code.replace(bug.replace, () => bug.find) : (ctx.locked_code || code);
        return '```javascript\n' + fixed.replace(/\s+$/, '') + '\n```\nFixed the logic error you described.';
      }
      return '```javascript\n// reviewed - no functional change\n' + code.replace(/\s+$/, '') + '\n```\n' +
        "I couldn't pinpoint the cause from that description. Tell me which input behaves wrongly and how.";
    },
  };

  function GeminiProvider(apiKey, model) {
    return {
      name: 'gemini', label: 'Google Gemini',
      async generate(ctx) {
        const body = {
          systemInstruction: { parts: [{ text: ctx.system }] },
          contents: [{ role: 'user', parts: [{ text: ctx.sent_text }] }],
          generationConfig: { maxOutputTokens: Math.max(64, Math.floor(ctx.max_output_tokens || 600)), temperature: 0.2 },
        };
        let data;
        try {
          const resp = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
            method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey }, body: JSON.stringify(body),
          });
          if (!resp.ok) throw new Error('HTTP ' + resp.status);
          data = await resp.json();
        } catch (e) { throw new ProviderError('Gemini request failed: ' + e.message); }
        const parts = (((data.candidates || [])[0] || {}).content || {}).parts;
        if (!parts) throw new ProviderError('Gemini returned no content');
        const u = data.usageMetadata || {};
        return { text: parts.map((p) => p.text || '').join(''), tokensIn: u.promptTokenCount || null, tokensOut: u.candidatesTokenCount || null, provider: 'gemini:' + model };
      },
    };
  }

  function getProvider(settings) {
    const choice = settings.provider || 'auto', key = settings.geminiKey || '';
    if (choice === 'gemini' || (choice === 'auto' && key)) {
      if (!key) throw new ProviderError('Gemini selected but no API key is set');
      return GeminiProvider(key, settings.geminiModel || 'gemini-2.0-flash');
    }
    return MockProvider;
  }

  QB.providers = { RENDERERS, extractCode, ProviderError, MockProvider, GeminiProvider, getProvider };
})();
