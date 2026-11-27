# QBuild-AI (HTML / CSS / JavaScript edition)

AI-assisted coding assessment that runs **entirely in the browser** - no Python, no Node, no server, no install.

## Run it
1. Unzip.  2. Double-click **`index.html`** (Chrome or Edge recommended).  3. First load takes a few seconds while it
replays five synthetic candidates through the real engines.

Logins: **admin** `admin123`, **evaluator** `review123`. Candidates: use the one-click demo buttons on the home page, or
create invites in *Admin > Launch sessions* and open the link **in the same browser**.

Tests: open `tests/run-tests.html` and press **Run tests** (24 tests; uses an in-memory DB, your data is untouched).

## Host it free on GitHub Pages
Push the **contents of this folder** (so `index.html` sits at the repository root) to a GitHub repo, then
*Settings > Pages > Build and deployment > Deploy from a branch > `main` / `(root)` > Save*.
Your site appears at `https://<your-username>.github.io/<repo-name>/` after about a minute. Every later push redeploys.
There is no build step and nothing to configure: all paths are relative, so it works under a sub-path.

## What is in it
| File | Role |
|---|---|
| `index.html`, `css/styles.css` | page shell and styles |
| `js/data.js` | 4 challenges: statement, 10-11 public/hidden tests, reference solution, controlled-bug rules, prompt-quality spec |
| `js/sandbox.js` | isolated execution: Web Worker + token gate + per-test watchdog (infinite loops are terminated) + bounded queue |
| `js/provider.js` | offline assistant simulator + optional Gemini (`fetch`) with retry and automatic fallback |
| `js/tokens.js` | token engine: estimation, 6 context-reduction techniques, live meter, prompt hints/compression |
| `js/scoring.js` | explainable 40/10/30/20 scoring, bug injection, evaluator adjustments |
| `js/workflow.js` | localStorage database + the whole assessment workflow |
| `js/seed.js` | five synthetic candidates replayed through the real workflow on a virtual clock |
| `js/xlsx.js` | dependency-free Excel (.xlsx) writer; 6-sheet scorecard workbook |
| `js/ui-*.js`, `js/main.js`, `js/charts.js` | views, router, SVG charts |

Feature parity with the Python edition: admin challenge setup (JSON tests, rubric that must total 100, "Validate in sandbox"),
candidate workspace (AI chat, editor, public/hidden tests, revision history, autosave, timer with auto-submit), prompt -> test ->
refine loop, deterministic bug injection + debug, explainable scorecards with evidence, token meter with warnings and hints,
integrity log (paste / tab-leave), evaluator review, token & cost analytics, Excel export.

## Differences from the Python edition
* Candidates write **JavaScript** (functions `isBalanced`, `topWords`, `mergeIntervals`, `romanToInt`), because a browser cannot run Python without a large runtime download.
* Data lives in this browser's `localStorage`. Invite links only work in the browser that created them. "Reset all demo data" is on the dashboard.

## Honest limits - read before real use
* **This is a front-end-only prototype, not a secure assessment system.** Everything (hidden tests, reference solutions, passwords, scoring) is in code the browser can read. A candidate who opens developer tools can see it. The password gates are a demo convenience, not security. For real hiring, keep tests/scoring on a server (see the Python edition) and use this UI as a client.
* **The sandbox is best-effort.** Worker isolation (no DOM/storage), an identifier deny-list, removed network globals and watchdog termination stop accidents and casual misuse; they are not a hardened sandbox against a determined attacker.
* **The offline assistant is a simulator**, not a language model: deterministic, so prompt quality is visible and demos are reproducible.
* **Gemini is optional and untested against the live API** (no key/network where this was built; request/response handling is unit-tested with a stubbed `fetch`). A key typed into the dashboard is stored in localStorage and sent from the browser - use a restricted key.
* Prompt-quality scoring is rule-based (regex per requirement area): deterministic and explainable, but can be gamed by keyword stuffing - treat evaluator review as the safety net.
* Token counts are estimates (provider-reported usage is used when Gemini returns it). "Saved" tokens are measured against a hypothetical naive baseline.
* Integrity flags are signals for humans, not verdicts. Browsers can detect tab changes and pastes only while this page is open.
