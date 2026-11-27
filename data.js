/* Seed challenges (JavaScript edition): statement, public/hidden tests, reference solution, controlled bug, quality spec.
   quality_spec.groups is the single source of truth for "requirement areas": the scorer rewards prompts that cover
   them and the offline assistant only implements each behaviour when the conversation asked for it. */
(function () {
  const QB = (window.QB = window.QB || {});
  const R = String.raw;

  QB.DEFAULT_RUBRIC = {
    prompt_quality: { max: 40, criteria: { clarity: 8, io_spec: 8, coverage: 12, examples: 6, concise: 6 } },
    prompt_improvement: { max: 10, quality_gain: 5, test_gain: 5 },
    test_cases: { max: 30, public_weight: 0.4 },
    debug_test_cases: { max: 20, bug_tests_weight: 0.7 },
  };

  const T = (id, args, expected, pub, tag) => ({ id, args, expected, public: pub, tag });

  QB.CHALLENGES = [
    {
      slug: 'balanced-brackets', title: 'Balanced Brackets', difficulty: 'Easy',
      function_name: 'isBalanced', signature: 'isBalanced(s: string) => boolean',
      time_limit_min: 40, token_budget: 2500, mock_key: 'brackets',
      statement:
        'Implement isBalanced(s) which returns true when every bracket in the string s is correctly closed.\n\n' +
        '- The bracket pairs are (), [] and {}.\n' +
        '- Brackets must close in the correct order ("([)]" is NOT balanced).\n' +
        '- Every other character is ignored.\n' +
        '- The empty string is balanced.\n\n' +
        'Use the AI assistant to generate the JavaScript. You are scored on how well you prompt, not on typing code yourself.',
      tests: [
        T('p1', ['()'], true, true, 'basic'), T('p2', ['([{}])'], true, true, 'types'),
        T('p3', ['(]'], false, true, 'mismatch'), T('p4', ['(()'], false, true, 'unclosed'),
        T('h1', [''], true, false, 'empty'), T('h2', ['([)]'], false, false, 'order'),
        T('h3', ['a[b]{c}(d)'], true, false, 'others'), T('h4', [')('], false, false, 'order'),
        T('h5', ['{[()()]}'], true, false, 'nested'), T('h6', ['((()'], false, false, 'unclosed'),
        T('h7', [']'], false, false, 'closing-first'),
      ],
      reference_solution:
`function isBalanced(s) {
  const pairs = { ')': '(', ']': '[', '}': '{' };
  const open = new Set(Object.values(pairs));
  const stack = [];
  for (const ch of s) {
    if (open.has(ch)) {
      stack.push(ch);
    } else if (ch in pairs) {
      if (stack.length === 0 || stack.pop() !== pairs[ch]) {
        return false;
      }
    }
  }
  return stack.length === 0;
}
`,
      bug_spec: {
        rules: [
          { id: 'unclosed-return', find: '  return stack.length === 0;\n', replace: '  return true;\n',
            description: 'Final check removed: unclosed opening brackets are accepted.' },
          { id: 'pop-compare', find: 'stack.pop() !== pairs[ch]', replace: 'stack[stack.length - 1] !== pairs[ch]',
            description: 'Peeks instead of popping: the stack never shrinks.' },
        ],
        fallback_code:
`function isBalanced(s) {
  const pairs = { ')': '(', ']': '[', '}': '{' };
  const open = new Set(Object.values(pairs));
  const stack = [];
  for (const ch of s) {
    if (open.has(ch)) {
      stack.push(ch);
    } else if (ch in pairs) {
      if (stack.length === 0 || stack.pop() !== pairs[ch]) {
        return false;
      }
    }
  }
  return true;
}
`,
        revealing_tests: ['p4', 'h6', 'p1', 'p2', 'h3', 'h5'],
        fix_signals: [R`unclosed|left ?over|remain|not empty|extra (open|opening)|stack.{0,20}empty|end of (the )?(string|loop)|opening brackets? (left|remain)`],
      },
      quality_spec: {
        topic: R`bracket|parenthes|balanc|brace|paren`,
        inputs: [R`\bstring\b|\bstr\b|\btext\b|characters?`],
        outputs: [R`\bbool|\btrue\b|\bfalse\b|\breturns?\b`],
        groups: [
          { key: 'types', label: 'all three bracket types ( ) [ ] { }',
            regex: R`\[|\{|square|curly|brace|all (three|types|kinds)|three (types|kinds)`,
            assumption: "Only '(' and ')' were treated as brackets." },
          { key: 'order', label: 'correct nesting / closing order',
            regex: R`order|nest|stack|interleav|mismatch|correctly (closed|matched)|proper|match(ing|ed)? (pair|type|bracket)|wrong type`,
            assumption: 'Balance was checked by counting each bracket type, not by order.' },
          { key: 'others', label: 'ignore non-bracket characters',
            regex: R`ignor|other char|non-?bracket|letters?|alphanumeric|any other|everything else|skip|other symbols`,
            assumption: 'Any non-bracket character makes the string invalid.' },
          { key: 'empty', label: 'empty string is balanced',
            regex: R`empty|blank|zero length|no characters`,
            assumption: 'The empty string was treated as not balanced.' },
        ],
      },
    },
    {
      slug: 'top-words', title: 'Top-N Word Frequency', difficulty: 'Medium',
      function_name: 'topWords', signature: 'topWords(text: string, n: number) => string[]',
      time_limit_min: 45, token_budget: 3000, mock_key: 'topwords',
      statement:
        'Implement topWords(text, n) returning the n most frequent words in text as an array of lowercase strings.\n\n' +
        '- A word is a maximal run of English letters (a-z, A-Z). Digits, punctuation and whitespace separate words.\n' +
        '- Counting is case-insensitive.\n' +
        '- Most frequent first; words with the same count are ordered alphabetically.\n' +
        '- If there are fewer than n distinct words, return all of them.',
      tests: [
        T('p1', ['the cat and the hat', 1], ['the'], true, 'basic'), T('p2', ['a b a c b a', 2], ['a', 'b'], true, 'basic'),
        T('p3', ['Hello hello HELLO world', 1], ['hello'], true, 'case'), T('p4', ['b a', 2], ['a', 'b'], true, 'ties'),
        T('h1', ['Hi, hi! HI?? yo.', 2], ['hi', 'yo'], false, 'punct'), T('h2', ['a1 b2 a3', 2], ['a', 'b'], false, 'digits'),
        T('h3', ['', 3], [], false, 'empty'), T('h4', ['x y z', 10], ['x', 'y', 'z'], false, 'n-large'),
        T('h5', ['one two two three three three', 2], ['three', 'two'], false, 'order'), T('h6', ['x y', 0], [], false, 'n-zero'),
      ],
      reference_solution:
`function topWords(text, n) {
  const words = text.toLowerCase().match(/[a-z]+/g) || [];
  const counts = new Map();
  for (const w of words) {
    counts.set(w, (counts.get(w) || 0) + 1);
  }
  const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  return ranked.slice(0, n).map(([w]) => w);
}
`,
      bug_spec: {
        rules: [
          { id: 'off-by-one-slice', find: 'ranked.slice(0, n)', replace: 'ranked.slice(0, n + 1)', description: 'Off-by-one: returns one word too many.' },
          { id: 'tie-break-dropped', find: 'b[1] - a[1] || (a[0] < b[0] ? -1 : 1)', replace: 'b[1] - a[1]', description: 'Tie-break by word removed.' },
        ],
        fallback_code:
`function topWords(text, n) {
  const words = text.toLowerCase().match(/[a-z]+/g) || [];
  const counts = new Map();
  for (const w of words) {
    counts.set(w, (counts.get(w) || 0) + 1);
  }
  const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  return ranked.slice(0, n + 1).map(([w]) => w);
}
`,
        revealing_tests: ['p1', 'p2', 'p3', 'p4', 'h5', 'h6'],
        fix_signals: [R`off.by.one|slice|n ?\+ ?1|one (too )?many|extra|too (long|many)|more than n`],
      },
      quality_spec: {
        topic: R`word|frequen|count|common|occurrence`,
        inputs: [R`\bstring\b|\bstr\b|\btext\b|sentence`, R`\bn\b|integer|\bint\b|number of`],
        outputs: [R`\blist\b|\barray\b|returns?`],
        groups: [
          { key: 'case', label: 'case-insensitive, lowercase output', regex: R`case|lower|upper|capital`, assumption: 'Words were compared case-sensitively.' },
          { key: 'punct', label: 'punctuation / non-letters separate words',
            regex: R`punct|special char|symbol|comma|period|non-?letter|separat|delimit|letters only|only letters`,
            assumption: 'Words were split on whitespace only, so punctuation stayed attached.' },
          { key: 'ties', label: 'ties broken alphabetically',
            regex: R`\btie|same (count|frequency|number)|equal (count|frequency)|alphabetic|lexico|sorted? (alphabet|by)`,
            assumption: 'Ties kept first-seen order.' },
          { key: 'digits', label: 'digits are separators, not part of words',
            regex: R`digit|numeric|numbers?\b|letters only|only letters|a-z`, assumption: 'Digits and underscores were treated as part of a word.' },
        ],
      },
    },
    {
      slug: 'merge-intervals', title: 'Merge Intervals', difficulty: 'Medium',
      function_name: 'mergeIntervals', signature: 'mergeIntervals(intervals: number[][]) => number[][]',
      time_limit_min: 45, token_budget: 3000, mock_key: 'intervals',
      statement:
        'Implement mergeIntervals(intervals) that merges all overlapping intervals and returns them sorted by start.\n\n' +
        '- Each interval is [start, end] with start <= end.\n- The input is NOT guaranteed to be sorted.\n' +
        '- Intervals that merely touch ([1,4] and [4,5]) are merged.\n- An interval fully inside another is absorbed.\n' +
        '- An empty input returns an empty array.',
      tests: [
        T('p1', [[[1, 3], [2, 6], [8, 10], [15, 18]]], [[1, 6], [8, 10], [15, 18]], true, 'basic'),
        T('p2', [[[1, 4], [4, 5]]], [[1, 5]], true, 'touch'), T('p3', [[[8, 10], [1, 3], [2, 6]]], [[1, 6], [8, 10]], true, 'unsorted'),
        T('p4', [[[1, 10], [2, 3]]], [[1, 10]], true, 'contained'), T('h1', [[]], [], false, 'empty'),
        T('h2', [[[5, 5]]], [[5, 5]], false, 'single'), T('h3', [[[1, 4], [0, 4]]], [[0, 4]], false, 'unsorted'),
        T('h4', [[[2, 3], [4, 5], [6, 7]]], [[2, 3], [4, 5], [6, 7]], false, 'disjoint'),
        T('h5', [[[1, 4], [2, 3], [3, 9]]], [[1, 9]], false, 'chain'), T('h6', [[[-5, -2], [-3, 0]]], [[-5, 0]], false, 'negative'),
      ],
      reference_solution:
`function mergeIntervals(intervals) {
  if (intervals.length === 0) {
    return [];
  }
  const ordered = [...intervals].sort((a, b) => a[0] - b[0]);
  const merged = [[...ordered[0]]];
  for (const [start, end] of ordered.slice(1)) {
    const last = merged[merged.length - 1];
    if (start <= last[1]) {
      last[1] = Math.max(last[1], end);
    } else {
      merged.push([start, end]);
    }
  }
  return merged;
}
`,
      bug_spec: {
        rules: [
          { id: 'touch-exclusive', find: 'start <= last[1]', replace: 'start < last[1]', description: 'Touching intervals are no longer merged (<= became <).' },
          { id: 'end-overwrite', find: 'last[1] = Math.max(last[1], end);', replace: 'last[1] = end;', description: 'End is overwritten instead of max().' },
        ],
        fallback_code:
`function mergeIntervals(intervals) {
  if (intervals.length === 0) {
    return [];
  }
  const ordered = [...intervals].sort((a, b) => a[0] - b[0]);
  const merged = [[...ordered[0]]];
  for (const [start, end] of ordered.slice(1)) {
    const last = merged[merged.length - 1];
    if (start < last[1]) {
      last[1] = Math.max(last[1], end);
    } else {
      merged.push([start, end]);
    }
  }
  return merged;
}
`,
        revealing_tests: ['p2', 'p4', 'h5'],
        fix_signals: [R`touch|adjacent|equal|<=|inclusive|endpoint|boundary|share`],
      },
      quality_spec: {
        topic: R`interval|merge|overlap`, inputs: [R`\blist\b|\barray\b|pairs?|\[\s*start`], outputs: [R`\blist\b|\barray\b|returns?|sorted`],
        groups: [
          { key: 'sort', label: 'input may be unsorted', regex: R`sort|unsorted|any order|out of order|ascending`, assumption: 'The input was assumed to be already sorted.' },
          { key: 'touch', label: 'touching intervals merge ([1,4]+[4,5])',
            regex: R`touch|adjacent|share an? ?end|endpoint|boundary|inclusive|equal to|<=|\[1, ?4\]`, assumption: 'Intervals that only touch were treated as separate.' },
          { key: 'contain', label: 'contained intervals are absorbed',
            regex: R`contain|nested|inside|within|swallow|absorb|enclos|subset|fully|largest end|max`, assumption: "A later interval's end always replaced the earlier end." },
          { key: 'empty', label: 'empty input returns []', regex: R`empty|no intervals|\[\]|zero intervals`, assumption: 'Empty input was not handled.' },
        ],
      },
    },
    {
      slug: 'roman-to-int', title: 'Roman Numeral Parser', difficulty: 'Easy',
      function_name: 'romanToInt', signature: 'romanToInt(s: string) => number',
      time_limit_min: 35, token_budget: 2200, mock_key: 'roman',
      statement:
        'Implement romanToInt(s) converting a valid Roman numeral (1-3999) to a number.\n\n' +
        '- Symbols: I=1 V=5 X=10 L=50 C=100 D=500 M=1000.\n' +
        '- A smaller symbol before a larger one is subtracted (IV=4, IX=9, XL=40, CM=900).\n' +
        '- Input may be lower-case and may have surrounding whitespace.',
      tests: [
        T('p1', ['III'], 3, true, 'additive'), T('p2', ['LVIII'], 58, true, 'additive'), T('p3', ['IV'], 4, true, 'subtractive'),
        T('p4', ['MCMXCIV'], 1994, true, 'symbols'), T('h1', ['ix'], 9, false, 'lowercase'), T('h2', [' XII '], 12, false, 'whitespace'),
        T('h3', ['MMMCMXCIX'], 3999, false, 'max'), T('h4', ['XLII'], 42, false, 'subtractive'),
        T('h5', ['CD'], 400, false, 'symbols'), T('h6', ['DCCC'], 800, false, 'symbols'),
      ],
      reference_solution:
`function romanToInt(s) {
  const values = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 };
  s = s.trim().toUpperCase();
  let total = 0;
  for (let i = 0; i < s.length; i++) {
    const v = values[s[i]];
    if (i + 1 < s.length && v < values[s[i + 1]]) {
      total -= v;
    } else {
      total += v;
    }
  }
  return total;
}
`,
      bug_spec: {
        rules: [
          { id: 'lt-to-lte', find: 'v < values[s[i + 1]]', replace: 'v <= values[s[i + 1]]', description: 'Equal neighbours are subtracted (< became <=): III evaluates wrongly.' },
          { id: 'sign-flip', find: 'total -= v;', replace: 'total += v;', description: 'Subtractive notation is added instead of subtracted.' },
        ],
        fallback_code:
`function romanToInt(s) {
  const values = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 };
  s = s.trim().toUpperCase();
  let total = 0;
  for (let i = 0; i < s.length; i++) {
    const v = values[s[i]];
    if (i + 1 < s.length && v <= values[s[i + 1]]) {
      total -= v;
    } else {
      total += v;
    }
  }
  return total;
}
`,
        revealing_tests: ['p1', 'p2', 'p3', 'p4', 'h1', 'h3'],
        fix_signals: [R`<=|equal|same (letter|numeral|symbol)|repeat|strictly|less than|III|identical`],
      },
      quality_spec: {
        topic: R`roman|numeral`, inputs: [R`\bstring\b|\bstr\b|numeral`], outputs: [R`\bint\b|integer|number|returns?`],
        groups: [
          { key: 'subtractive', label: 'subtractive notation (IV=4, IX=9)',
            regex: R`subtract|\biv\b|\bix\b|\bxl\b|\bxc\b|\bcd\b|\bcm\b|smaller (symbol|numeral|letter)|before a (larger|bigger)`, assumption: 'Symbols were simply added (no subtractive pairs).' },
          { key: 'symbols', label: 'all seven symbols incl. D and M',
            regex: R`seven|all (the )?(symbols|letters|numerals)|\bm\b.{0,12}1000|1000|\bd\b.{0,12}500|3999`, assumption: 'Only I, V, X, L, C were mapped.' },
          { key: 'lower', label: 'accepts lower-case input', regex: R`lower|case|insensitive|upper`, assumption: 'Input was assumed to be upper-case.' },
          { key: 'strip', label: 'trims surrounding whitespace', regex: R`whitespace|spaces?\b|trim|strip|padd`, assumption: 'Surrounding whitespace was not handled.' },
        ],
      },
    },
  ];
})();
