/* Seeds the four challenges and five synthetic candidates.
   The candidates are NOT hard-coded rows: each is a script of prompts/edits replayed through the same workflow functions
   the live UI uses (virtual clock for timestamps), so scores, token logs, savings and integrity events come from the real engines. */
(function () {
  const QB = (window.QB = window.QB || {});
  const W = () => QB.workflow;

  function seedChallenges() {
    const have = new Set(QB.db.data.challenges.map((c) => c.slug));
    for (const c of QB.CHALLENGES) {
      if (have.has(c.slug)) continue;
      QB.db.insert('challenges', { ...JSON.parse(JSON.stringify(c)), languages: ['javascript'], rubric: JSON.parse(JSON.stringify(QB.DEFAULT_RUBRIC)), active: true, created_at: Date.now() / 1000 });
    }
  }

  const paste = (intro, tail) => (code) => `${intro}\n\`\`\`javascript\n${code}\`\`\`\n${tail || ''}`.trim();

  const CANDIDATES = [
    { name: 'Aisha Rahman', challenge: 'balanced-brackets', gap: [70, 150],
      generate: ['Write a JavaScript function isBalanced(s) that returns true if every bracket in the string s is correctly closed. Brackets are (), [] and {}; they must close in the correct nesting order, so isBalanced("([)]") returns false. Ignore all other characters. The empty string is balanced. Code only.'],
      debug: [{ prompt: 'isBalanced("(()") returns true. Opening brackets left unclosed on the stack at the end must make it return false. Code only.' }], events: [] },
    { name: 'Ben Carter', challenge: 'balanced-brackets', gap: [90, 200],
      generate: [
        'Hello! Could you please help me? I would like you to basically write a function that checks if the brackets in a string are balanced. Thank you so much in advance! It should return true or false.',
        'Thanks. Please make sure it also handles square brackets and curly braces, not just parentheses. Could you please write the function again? Remember I want a function that checks if the brackets in a string are balanced. It should return true or false.',
        paste('Still not right, please look at this code again and fix it:', 'The brackets must close in the correct nesting order, so a mismatch like ([)] should be false. Please also remember that other characters should simply be ignored and an empty string is balanced. Thank you!'),
        'Could you please also make sure that the empty string is balanced and other characters are ignored. Thank you so much! I want a function that checks if the brackets in a string are balanced.'],
      debug: [{ prompt: 'Please fix the bug, something is wrong with the function. Thanks!' },
        { prompt: 'It is still wrong, could you please look at it again and fix whatever is broken? Thanks!' },
        { prompt: 'Test isBalanced("(()") fails: expected false but got true. Please fix it.' }],
      events: [['paste', { length: 612 }], ['blur'], ['focus', {}, 70], ['blur'], ['focus', {}, 95], ['blur'], ['focus', {}, 40]] },
    { name: 'Chitra Menon', challenge: 'merge-intervals', gap: [100, 220],
      generate: ['write a function to merge intervals',
        'Input is an array of [start, end] pairs that may be unsorted, so sort by start first. Intervals that touch at an endpoint, like [1,4] and [4,5], merge into [1,5].',
        'An interval fully inside another is absorbed ([1,10] and [2,3] gives [1,10]). Empty input returns []. Return the merged array sorted by start.'],
      debug: [{ manual_fix: true }], events: [['blur'], ['focus', {}, 25]] },
    { name: 'Dev Patel', challenge: 'top-words', gap: [80, 170],
      generate: ['write topWords function that returns the top n frequent words in a text', 'make it case insensitive and ignore punctuation', 'words with the same count should be sorted alphabetically'],
      debug: [{ prompt: 'fix it' }, { prompt: 'it does not work, please fix' }],
      events: [['paste', { length: 480 }], ['paste', { length: 520 }], ['blur'], ['focus', {}, 140], ['blur'], ['focus', {}, 130], ['blur'], ['focus', {}, 60], ['blur'], ['focus', {}, 50]] },
    { name: 'Elena Ruiz', challenge: 'roman-to-int', gap: [90, 180],
      generate: [
        "Write romanToInt(s) that converts a Roman numeral string to a number. Use subtractive notation (IV=4, IX=9). Return a number. Example: romanToInt('IV') returns 4.",
        paste('This is the current code, it fails MCMXCIV (expected 1994, got NaN):', 'Map all seven symbols I V X L C D M (D=500, M=1000). Remember to use subtractive notation like IV = 4. The input is a string and the result is a number.'),
        paste("Here is my code again, almost there. Input can be lower-case ('ix' gives 9) and may have surrounding whitespace which must be stripped.", 'Remember all seven symbols and subtractive notation must still work.')],
      debug: [{ prompt: paste('Here is the current code. It gives the wrong answer for III (expected 3):', 'Two equal neighbouring letters must be added, not subtracted - the comparison should be strictly less than, not <=.') }],
      events: [['blur'], ['focus', {}, 30]] },
  ];

  const resolve = (item, draft) => (typeof item === 'function' ? item(draft) : item);

  // A synthetic candidate who runs out of budget simply cannot ask more - exactly what a real candidate would experience.
  async function ai(tok, prompt) {
    try { return await W().aiRequest(tok, prompt); }
    catch (e) { if (e instanceof W().WorkflowError && ['insufficient_budget', 'budget_exhausted'].includes(e.code)) return null; throw e; }
  }

  async function runCandidate(script, base) {
    const ch = QB.db.data.challenges.find((c) => c.slug === script.challenge), clock = QB.clock;
    clock.setVirtual(base);
    const sess = W().createInvite(ch.id, script.name, { email: script.name.split(' ')[0].toLowerCase() + '@example.com', synthetic: true }), tok = sess.token;
    W().startSession(tok);
    const [lo, hi] = script.gap, gap = (i) => lo + ((hi - lo) * ((i * 37) % 10)) / 10;
    for (let i = 0; i < script.generate.length; i++) {
      clock.advance(gap(i));
      await ai(tok, resolve(script.generate[i], W().sessionByToken(tok).draft_code));
      if (i === 0) { clock.advance(25); await W().runCode(tok, W().sessionByToken(tok).draft_code); }
    }
    let state = await W().clientState(tok);
    if (!state.can_lock) { clock.advance(20); await W().runCode(tok, W().sessionByToken(tok).draft_code); state = await W().clientState(tok); }
    if (state.can_lock) {
      clock.advance(30);
      await W().lockPhase(tok);
      for (let j = 0; j < script.debug.length; j++) {
        clock.advance(gap(j + 5));
        const cur = W().sessionByToken(tok), step = script.debug[j];
        if (step.manual_fix) {
          const bug = cur.bug_info;
          await W().runCode(tok, bug.replace ? cur.draft_code.replace(bug.replace, () => bug.find) : cur.locked_code);
        } else await ai(tok, resolve(step.prompt, cur.draft_code));
        if (W().sessionByToken(tok).status !== 'active') break;
        const latest = (await W().clientState(tok)).last_run;
        if (latest && latest.public_passed === latest.public_total && latest.hidden_passed === latest.hidden_total) break;
      }
    }
    clock.advance(40);
    let t = base + 120;
    for (const ev of script.events) { t += ev[2] || 45; QB.db.insert('events', { session_id: sess.id, ts: t, kind: ev[0], payload: ev[1] || {} }); }
    await W().submit(tok);
    clock.clear();
  }

  async function seedSynthetic(onProgress) {
    if (QB.db.data.sessions.some((s) => s.synthetic)) return;
    const base = Date.now() / 1000 - 3 * 86400;
    for (let i = 0; i < CANDIDATES.length; i++) {
      if (onProgress) onProgress(i, CANDIDATES.length, CANDIDATES[i].name);
      await runCandidate(CANDIDATES[i], base + i * 5400);
    }
    QB.db.flush();
  }

  QB.seed = { seedChallenges, seedSynthetic, CANDIDATES };
})();
