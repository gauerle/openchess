# Phase 2 — Drill (Milestone 0): Shaping

Source of truth: `DIRECTIVES.md` v1.1 (§2, §4, §5.1–5.3, §6, §8, §10, §12 Milestone 0, §13, §14). §3 decisions are not reopened here.

## Frame

### Source

> §13 Phase 2. Drill — Repertoire from ECO + bundle; drill screen; grades; learning steps; Wikibooks excerpts → **Milestone 0: daily use starts**
>
> §12 Milestone 0 — usable every day
> - Pick an opening by its ECO name; your moves are filled in from a small bundle checked into the repository (one sampled month, one rating band, one time control), editable by hand.
> - Drill screen: FSRS with learning steps, soft fails, grade mapping, credit only for unassisted moves.
> - Coverage goal and daily new-card limit, with the reason shown for every new item.
> - Wikibooks excerpts fetched live, with credit.
> - Local storage with log export. No game import yet.
>
> §14 End-to-end: one Playwright smoke test of a full drill, added at Milestone 0.

### Problem
- `core` can name positions and the bundle knows what players rated 800–999 play in rapid, but nothing turns that into a repertoire, and there is no screen to train on.
- The founder cannot start daily training, so no real review data exists to tune the learning model later (Phase 8).

### Outcome
- The founder opens the app every day, picks openings by ECO name, and drills a repertoire filled in from the bundle, scheduled by FSRS, with the reason for every new item and a credited Wikibooks excerpt where one exists.
- All state lives in the browser, is rebuilt from an append-only review log, and can be exported.

## Facts found (spikes, 2026-12-05)

| # | Fact | Source |
|---|------|--------|
| F1 | The bundle (`data/bundles/2025-09-800-rapid.sqlite.gz`, 3.1 MB gzip, 21.7 MB SQLite) has 72,332 positions and 110,074 moves; positions reached by at least 13 games; 99.3% of positions have an evaluation | Phase 1 build, golden test |
| F2 | `moves.games` counts only moves made by a player rated 800–999 (Phase 1 Q3); `positions.games` counts every game. At the start position, stored White moves sum to 938,224 of 1,271,577 games. So an opponent move's frequency is `moves.games / Σ moves.games` over the stored moves of that position | bundle query |
| F3 | A repertoire built from the bundle with the Practical rule (§8, 4% win probability, Lichess formula) and coverage 1 in 100: **67 cards** for White after 1.e4 (the start card + 66), 67 for White in the Italian, 49 for Black with 1…c5. Coverage 1 in 50: 36 cards; 1 in 200: 127 (White, 1.e4). At 10 new cards a day, one side takes 1–2 weeks. Measured on the rebuilt bundle (evaluation fix e71c155), without the depth and advantage stops; before the fix: 64, 53, 48, 37 and 111. (Corrected after Task 4: the Python prototype gave 63, 44, 59 and 109; its 59 wrongly included Black's answers to 1.d4) | `buildRepertoire` over the bundle (Task 4) |
| F4 | Wikibooks has **2,680** non-redirect pages under `Chess Opening Theory/`; titles are move orders (`Chess Opening Theory/1. e4/1...c5/2. Nf3`). Listing them takes 7 API requests (`generator=allpages`, `prop=info` gives the wikitext length) | MediaWiki API |
| F5 | **2,670** titles replay into positions (the 10 failures are index pages like "ECO volume A"); 2,667 distinct positions, 3 transpositions. 139 pages are under 300 bytes of wikitext (stubs) | python-chess replay |
| F6 | 1,443 bundle positions have a page (1,391 non-stub); weighted by games, 46.8% of position visits have a page; 61 of the 63 positions reached by at least 1 in 100 games have one | bundle × page index |
| F7 | `action=query&prop=extracts&explaintext=1&origin=*` returns the page as plain text with `==` section headings (9,186 characters for 1…c5) and `access-control-allow-origin: *`; `prop=info&inprop=url` gives the page URL and `lastrevid` | MediaWiki API |
| F8 | Versions today: ts-fsrs 6.0.1 (MIT; `learning_steps`, `relearning_steps`, `request_retention` 0.9 default), chessground 9.2.1 (GPL-3.0), sql.js 1.17.0, Dexie 4.4.7, Tailwind 4.3.5, vite-plugin-pwa 2.0.0 (supports Vite 8), @playwright/test 1.65.2. None is installed yet | npm |
| F9 | `apps/web` is an empty React 19 + Vite 8 shell (`App.tsx`, `main.tsx`) | repository |
| F10 | `stockfish` 19.0.1 (npm, GPL-3.0, nmrugg/stockfish.js) ships `stockfish-19-lite-single.js` + `.wasm` (28 KB + 1.8 MB): single-threaded, so it needs no `SharedArrayBuffer` and no COOP/COEP headers, which GitHub Pages cannot send. The full builds are 99 MB | npm package |
| F11 | Lichess cloud evaluation: `GET https://lichess.org/api/cloud-eval?fen=…` answers from Lichess's stored evaluations (404 when it has none); one request at a time, wait a full minute after a 429 (§11) | Lichess API docs, §11 |

## Requirements (R)

| ID | Requirement | Status |
|----|-------------|--------|
| R0 | The founder can train their chosen openings every day in the browser (Milestone 0) | Core goal |
| R1 | Openings are picked by ECO name and side; at your turn the move is filled in from the bundle by the Practical rule (§8) and can be changed by hand | Must-have |
| R2 | The repertoire covers every opponent reply whose reach probability is at least 1 in N (coverage goal, default 100, user setting); reach is summed over every path, so transpositions count (§4.3) | Must-have |
| R3 | One card per position at your turn, holding a set of accepted moves; progress is shared across openings and transpositions (D6) | Must-have |
| R4 | A move you have already learned never changes unless you change it, even when the bundle or settings change | Must-have |
| R5 | Grading follows §5.1: Good / Hard / Again by the grade table, the 20 s threshold, soft fail "OK — but your move here is X" for sound moves, only unassisted moves count, retries in the same session are not recorded | Must-have |
| R6 | Scheduling with FSRS (ts-fsrs v6): learning steps 1 min, 10 min; relearning 10 min; target retention 0.9 (user setting); default parameters (§5.2) | Must-have |
| R7 | New material is ordered by reach probability (D8), grouped into lessons that end by the §5.3 rule (see R21), at most 10 new cards a day (user setting); a session holds at most 10 due positions (user setting) | Must-have |
| R8 | Every new item shows why it was chosen: its reach as "about 1 in N games" and the lesson's ECO name, labelled "from game data" (principle 1, 5) | Must-have |
| R9 | The position on the board shows a Wikibooks excerpt when a page exists, fetched live, with page title, link, history link and "CC BY-SA 4.0"; otherwise it says so, links the nearest explained position and shows a "from game data" line (§6) | Must-have |
| R10 | The review log is append-only and versioned (`{ v, ts, cardKey, move, grade, assisted, flags, source }`); card state is rebuilt by replaying it, and replaying always gives the same state (§10, §14) | Must-have |
| R11 | All state lives in the browser (IndexedDB); the app works offline once loaded; the review log and repertoire can be exported as one file | Must-have |
| R12 | `core` stays pure (no UI, no clock or randomness inside; the clock comes in as input); position keys come only from `positionKey()` | Must-have |
| R13 | No AI-generated explanations; data sentences are labelled "from game data" (D5) | Must-have |
| R14 | One Playwright smoke test drives a full drill end to end (§14) | Must-have |
| R15 | A frequency needs at least `minGames` (50) in-band games behind it; below that, the position adds no opponent replies (the one-band bundle has no neighbouring band to fall back on, §4.4) | Must-have |
| R16 | The founder can reach the app where they train, including on the phone | Must-have |
| R17 | Nothing from Phase 3+: no priority score, compression, accuracy check, game import, "my move" setting, similarity | Must-have |
| R18 | After a miss, you can say it was a slip (misclick or lapse of attention) before the answer is shown, and try once more (Q1) | Must-have |
| R19 | The soft-fail check has an evaluation for the move played even outside the bundle (Q3) | Must-have |
| R20 | Lines stop at a repertoire depth (default your 12th move, at most 15) and where your move reaches an advantage that holds against the replies played at your rating and in their game results, with no covered refutation (60%); both are user settings (Q6, Q8) | Must-have |
| R21 | Lessons end after a set number of your moves (default 6, user setting) or where the line stops; ECO names label lessons but do not end them (Q5) | Must-have |
| R22 | You can build your lines step by step: walk the tree from the start, see each move's game statistics and evaluation, choose your move, and see where the line stops (depth or advantage) (Q7) | Must-have |
| R23 | In the drill, a sound other order of your moves counts as correct when the opponent's most played reply comes back to your line, and the drill shows, from game data, which replies come back and which leave (Q9) | Must-have |
| R24 | When a line stops, the app says why with the numbers and points to the next variation to train (Q10) | Must-have |

## Shapes

### A, B, C: Where the repertoire lives

| Part | Mechanism |
|------|-----------|
| **A** | **Fully derived:** store only the picked lines, hand edits and settings; the whole repertoire (cards, accepted moves, lessons) is recomputed from the bundle at every load |
| **B** | **Materialised at pick time:** picking an opening expands the whole tree once and stores every card with its accepted moves in IndexedDB; edits change the stored tree |
| **C** | **Derived, frozen on introduction:** like A, but when a card is introduced (or edited) its accepted moves are written to the `repertoire` store and win over the derived suggestion from then on |

| Req | Requirement | Status | A | B | C |
|-----|-------------|--------|---|---|---|
| R1 | Openings are picked by ECO name and side; at your turn the move is filled in from the bundle by the Practical rule (§8) and can be changed by hand | Must-have | ✅ | ✅ | ✅ |
| R2 | The repertoire covers every opponent reply whose reach probability is at least 1 in N (coverage goal, default 100, user setting); reach is summed over every path, so transpositions count (§4.3) | Must-have | ✅ | ❌ | ✅ |
| R3 | One card per position at your turn, holding a set of accepted moves; progress is shared across openings and transpositions (D6) | Must-have | ✅ | ✅ | ✅ |
| R4 | A move you have already learned never changes unless you change it, even when the bundle or settings change | Must-have | ❌ | ✅ | ✅ |

**Notes:**
- A fails R4: a new bundle or a different coverage goal can change the Practical move at a position you have already learned.
- B fails R2: a later change of the coverage goal, or a hand edit that sends the line elsewhere, needs the tree expanded again; B then becomes A plus a second copy to keep in step.

### W: How a position finds its Wikibooks page

| Part | Mechanism |
|------|-----------|
| W-A | At first use the browser lists the 2,680 titles (7 requests), replays them with `core` and caches the index in IndexedDB |
| W-B | A script in `packages/core` (Node, using `positionKey()`) lists and replays the titles once and writes `data/wikibooks/index.json` (title, key, length); the app ships it; refreshed by hand like the bundle |

| Req | Requirement | Status | W-A | W-B |
|-----|-------------|--------|-----|-----|
| R9 | The position on the board shows a Wikibooks excerpt when a page exists, fetched live, with page title, link, history link and "CC BY-SA 4.0"; otherwise it says so, links the nearest explained position and shows a "from game data" line (§6) | Must-have | ✅ | ✅ |
| R11 | All state lives in the browser (IndexedDB); the app works offline once loaded; the review log and repertoire can be exported as one file | Must-have | ✅ | ✅ |
| R12 | `core` stays pure (no UI, no clock or randomness inside; the clock comes in as input); position keys come only from `positionKey()` | Must-have | ✅ | ✅ |

**Notes:**
- Both pass. W-B is chosen: the index is a reviewed, committed file like the bundle; tests can pin its numbers (F5); the first session makes no extra requests. Page text is still fetched live (§6).

## Selected shape: C + W-B

| Part | Mechanism | Flag |
|------|-----------|:----:|
| **C1** | **Opening data** (`core` `opening-data.ts`): the `OpeningData` type (positions with games and evaluation, moves with SAN, target and counts) and win-probability helpers (Lichess formula); `apps/web` loads the bundle with `fetch` → `DecompressionStream('gzip')` → sql.js → `OpeningData` once per session | |
| **C2** | **Reach** (`core` `reach.ts`): dynamic programming up to ply 30, your moves certain, opponent moves at `games / Σ games` (F2), summed over every path, edges back onto the current path ignored; opponent replies only where Σ ≥ `minGames` | |
| **C3** | **Practical move** (`core` `practical.ts`): most-played in-band move among moves whose resulting position is within 4 points of win probability of the best known; returns the data for the reason ("played in 41% at 800–999, engine +0.2") | |
| **C4** | **Repertoire** (`core` `repertoire.ts`, `lessons.ts`): from picked ECO lines (your side's moves fixed up to the line's end), frozen accepted moves, hand edits and settings → cards (position key, accepted moves, reach, ECO name, where the line stops) and lessons; frozen moves win over C3. A line stops after your `depth`-th move, and no replies are followed after your move when the position's bundle evaluation gives you ≥ `advantageStop` win probability (R20). Lessons follow the most-reached line and end after `lessonLength` of your moves or where the line stops; named by the deepest ECO name on the lesson's line (R21) | |
| **C5** | **Grading** (`core` `grading.ts`): per card in an item: accepted on the first try within 20 s → Good; after 20 s, or after an earlier miss in the same item, or after a slip at this card → Hard; miss → Again. A non-accepted move first offers "Slip — try again" or "Show my move" (once per card): after a slip the retry is graded (at most Hard; a second miss is Again) and the entry carries the `slip` flag; slips do not downgrade later cards. On reveal: sound move (within 4 points of win probability of the position's evaluation, via C13) → "OK — but your move here is X"; otherwise "Your move here is X". Retries of failed cards later in the session are not recorded. Thinking time comes in as input | |
| **C6** | **Scheduler** (`core` `scheduler.ts`): ts-fsrs v6 with learning 1 min, 10 min, relearning 10 min, retention from settings; card state = replay of the review log (property test: same log, same state); due list at a given time | |
| **C7** | **Session** (`core` `session.ts`): §5.3 items. A card is due when its recall probability is below the target retention. Due cards are grouped into lines from the start: an item is a repertoire line, auto-played up to its first due card and running to its deepest due card; cards on the way that are not due are graded only if you fail them. Items take at most `sessionSize` due positions, each counted once, in repertoire order (Phase 3 adds the priority score and compression). Then new lessons by reach within the daily limit (cards introduced today counted from the log); a lesson is an item whose new cards are introduced along the line. Learning-step cards that fall due during the session come back as one-card items | |
| **C8** | **Storage** (`apps/web`, Dexie): stores `reviewLog` (append-only, `v: 1`), `repertoire` (picks, frozen and edited moves), `explanations` (cached excerpts), `settings`; export and import of one JSON file | |
| **C9** | **Opening picker** (`apps/web`): search the 3,865 ECO names by name or code, choose White or Black, see card count and lessons before adding | |
| **C10** | **Drill screen** (`apps/web`): chessground board; earlier moves auto-played; your move checked by C5; feedback (correct, soft fail, mistake) and the right move shown; failed cards come back later in the session without being recorded; reason panel for new items; due and new counts | |
| **C11** | **Line builder** (`core` `builder.ts` + `apps/web`): walk the tree from the start (or from a card); at your turn, the bundle's moves with share at 800–999, results, evaluation and win probability ("from game data"), your current move marked → choose it (`setAccepted`, source `edited`), also accept another, or remove one; at the opponent's turn, the replies with share and reach, those below the coverage goal greyed and not followed; markers where the line stops ("Advantage: you win about X% (from game data)", "Depth reached"); back one move. Replaces the per-position move editor (R1, R22) | |
| **C12** | **Wikibooks** (W-B): `data/wikibooks/index.json` from a Node script using `positionKey()`; the app fetches the excerpt live (`prop=extracts`, `origin=*`, `Api-User-Agent`, one request at a time), caches it in `explanations`, shows title, page link, history link, "CC BY-SA 4.0"; skips stubs; with no page, names the nearest ancestor with a page and shows a "from game data" line | |
| **C13** | **Evaluations** (`apps/web` `evals.ts`, behind a `core` interface): bundle first; then Lichess cloud evaluation (one request at a time, a full minute's wait after a 429); then Stockfish 19 lite single-threaded in a Web Worker, loaded only when needed, fixed depth; results cached in IndexedDB. Stockfish's licence and source link are shipped on an About page (§11) | |
| **C14** | **App shell**: Tailwind, PWA (vite-plugin-pwa) caching the app, the bundle and the index for offline use (Stockfish cached at first use, not up front); settings screen (coverage goal, new cards a day, session size, retention, repertoire depth, lesson length, advantage stop) | |
| **C15** | **Smoke test**: Playwright drives pick an opening → learn a lesson → review a card → export | |
| **C16** | **Hosting** (Q2): GitHub Pages, deployed by a workflow on every push to `main` (`actions/deploy-pages`); Vite `base` set to the repository path; the founder turns on Pages (Settings → Pages → Source: GitHub Actions). Cloudflare Pages (§10) later | |

### Fit check (R × C)

| Req | Requirement | Status | C |
|-----|-------------|--------|---|
| R0 | The founder can train their chosen openings every day in the browser (Milestone 0) | Core goal | ✅ |
| R1 | Openings are picked by ECO name and side; at your turn the move is filled in from the bundle by the Practical rule (§8) and can be changed by hand | Must-have | ✅ |
| R2 | The repertoire covers every opponent reply whose reach probability is at least 1 in N (coverage goal, default 100, user setting); reach is summed over every path, so transpositions count (§4.3) | Must-have | ✅ |
| R3 | One card per position at your turn, holding a set of accepted moves; progress is shared across openings and transpositions (D6) | Must-have | ✅ |
| R4 | A move you have already learned never changes unless you change it, even when the bundle or settings change | Must-have | ✅ |
| R5 | Grading follows §5.1: Good / Hard / Again by the grade table, the 20 s threshold, soft fail "OK — but your move here is X" for sound moves, only unassisted moves count, retries in the same session are not recorded | Must-have | ✅ |
| R6 | Scheduling with FSRS (ts-fsrs v6): learning steps 1 min, 10 min; relearning 10 min; target retention 0.9 (user setting); default parameters (§5.2) | Must-have | ✅ |
| R7 | New material is ordered by reach probability (D8), grouped into lessons that end by the §5.3 rule (see R21), at most 10 new cards a day (user setting); a session holds at most 10 due positions (user setting) | Must-have | ✅ |
| R8 | Every new item shows why it was chosen: its reach as "about 1 in N games" and the lesson's ECO name, labelled "from game data" (principle 1, 5) | Must-have | ✅ |
| R9 | The position on the board shows a Wikibooks excerpt when a page exists, fetched live, with page title, link, history link and "CC BY-SA 4.0"; otherwise it says so, links the nearest explained position and shows a "from game data" line (§6) | Must-have | ✅ |
| R10 | The review log is append-only and versioned (`{ v, ts, cardKey, move, grade, assisted, flags, source }`); card state is rebuilt by replaying it, and replaying always gives the same state (§10, §14) | Must-have | ✅ |
| R11 | All state lives in the browser (IndexedDB); the app works offline once loaded; the review log and repertoire can be exported as one file | Must-have | ✅ |
| R12 | `core` stays pure (no UI, no clock or randomness inside; the clock comes in as input); position keys come only from `positionKey()` | Must-have | ✅ |
| R13 | No AI-generated explanations; data sentences are labelled "from game data" (D5) | Must-have | ✅ |
| R14 | One Playwright smoke test drives a full drill end to end (§14) | Must-have | ✅ |
| R15 | A frequency needs at least `minGames` (50) in-band games behind it; below that, the position adds no opponent replies (the one-band bundle has no neighbouring band to fall back on, §4.4) | Must-have | ✅ |
| R16 | The founder can reach the app where they train, including on the phone | Must-have | ✅ |
| R17 | Nothing from Phase 3+: no priority score, compression, accuracy check, game import, "my move" setting, similarity | Must-have | ✅ |
| R18 | After a miss, you can say it was a slip (misclick or lapse of attention) before the answer is shown, and try once more (Q1) | Must-have | ✅ |
| R19 | The soft-fail check has an evaluation for the move played even outside the bundle (Q3) | Must-have | ✅ |
| R20 | Lines stop at a repertoire depth (default your 12th move, at most 15) and where your move reaches an advantage that holds against the replies played at your rating and in their game results, with no covered refutation (60%); both are user settings (Q6, Q8) | Must-have | ✅ |
| R21 | Lessons end after a set number of your moves (default 6, user setting) or where the line stops; ECO names label lessons but do not end them (Q5) | Must-have | ✅ |
| R22 | You can build your lines step by step: walk the tree from the start, see each move's game statistics and evaluation, choose your move, and see where the line stops (depth or advantage) (Q7) | Must-have | ✅ |
| R23 | In the drill, a sound other order of your moves counts as correct when the opponent's most played reply comes back to your line, and the drill shows, from game data, which replies come back and which leave (Q9) | Must-have | ✅ |
| R24 | When a line stops, the app says why with the numbers and points to the next variation to train (Q10) | Must-have | ✅ |

All requirements pass; no part is flagged.

## Choices decided by the founder (2026-12-05)

| # | Choice | Decision |
|---|--------|----------|
| Q1 | §5.1 "Hard: accepted move … after a wrong attempt in the same item": what counts as a wrong attempt | A miss earlier in the same item: your later correct moves in that item are Hard. **Plus a button** to say a miss was a slip (misclick or lapse of attention) rather than a true miss; C5 defines it. This adds to §5.1, so `DIRECTIVES.md` is updated with it |
| Q2 | Where Milestone 0 runs for daily use | **GitHub Pages for now**; Cloudflare Pages (§10) later. `DIRECTIVES.md` §10 notes it |
| Q3 | Where evaluations come from when the bundle has none for the move played | **Bundle, then Lichess cloud evaluation, then Stockfish WASM** in the browser (§9 order), all in Phase 2 |
| Q4 | Session items before Phase 3 | **§5.3 items now**; Phase 3 adds the priority score, compression and the accuracy check |
| Q5 | Where a lesson ends (after Task 5 showed 62–78% one-card lessons under "stop at the first named position") | **By length**: a lesson holds up to `lessonLength` of your moves (default 6, user setting) and ends earlier only where the line stops; ECO names label lessons. `DIRECTIVES.md` §5.3 updated (1.3) |
| Q6 | How deep lines go | **Repertoire depth** setting (default your 12th move, at most 15) and an **advantage stop**: after your move, a position where you win ≥ 60% (Lichess formula) follows no replies. `DIRECTIVES.md` §4.2 updated (1.3) |
| Q7 | Chessbook-style building | **Step-by-step line builder in Phase 2** (C11), replacing the per-position move editor. `DIRECTIVES.md` §4.2, §12 updated (1.3) |
| Q8 | What the advantage stop looks at | **Replies played at your rating and the game results**: the frequency-weighted engine score over the replies, your score in games at 800–999, and no reply above the coverage goal below 50% for you; all at 60%. `DIRECTIVES.md` §4.2 updated (1.4) |
| Q9 | Interchangeable move orders | **The drill shows when order matters**: a sound other move whose most played reply comes back to a later move of yours in the item counts as correct (flag `order`); otherwise it is a soft fail. Either way the drill lists each reply's share and whether it leads back, from game data, with no prose reasons. `DIRECTIVES.md` §5.1 updated (1.4) |
| Q10 | How the stop should improve | **A practical evaluation fitted from data**, better as bundles grow and your games come in; version 1 is the Q8 rule with its numbers in one place; research in `spike-practical-evaluation.md` first, before Task 5C (founder: "Research first"). When a line stops, the app says why and points to the next variation. `DIRECTIVES.md` §4.2 updated (1.4) |
| Q11 | Which model the stop uses (after the spike) | **The blend**: expected score at your rating = engine over the replies people play through a curve fitted at 800–999, blended with the games' results (m = 60); stop at 60% with no covered refutation. `DIRECTIVES.md` §4.2 updated (1.5) |
| Q21 | Whole-branch review | **Deploy now; the same-day repeat of missed quiz cards goes to the Phase 3 simulator.** Before deploy: **remove a pick**, **keep storage + last export date**, **honest Home counts**, **game counts in the builder** ("few games" below `minGames`). **An edited learned card is shown once** with its new move, schedule kept. **Progress (§5.5) in Phase 3.** `DIRECTIVES.md` §4, §5, §6, §10, §13 updated (1.16) |
| Q20 | Settings, updates, install (after Task 16) | **Settings ask** before dropping learned cards, as the builder does. **Updates**: a "New version — Reload" bar; nothing switches under an open page. **Advantage stop** stays 55–90%, no "off". **Install to home screen** (icon, manifest) after Milestone 0. `DIRECTIVES.md` §4.2 updated (1.15) |
| Q19 | Edits that drop learned cards (after Task 15) | **Ask when learned cards drop**: "Make this my move" (or "Remove") that drops learned cards from the repertoire asks first, with the count; edits that drop only unlearned cards go through at once. History is kept and returns with the line. `DIRECTIVES.md` §4.2 updated (1.14) |
| Q18 | Wikibooks panel (after Task 14) | **A lesson shows the page after the move it teaches** (Black learning 1…c5 never saw the Sicilian page). **Reviews: only after a miss**, held until the item ends (an excerpt at card N named the moves of later cards), for **both moves**: yours, then the one you played. **Short excerpts**: founder, "do not render the whole page … only the relevant comment to the move"; wanted "the whys and whens … in a direct, succinct manner" → interim: first sentences (about 300 characters) + "Read more"; other sources and data-derived dos and don'ts go to a spike (`spike-explanation-sources.md`). `DIRECTIVES.md` §6 updated (1.12) |
| Q17 | Move-order facts (after Task 13) | **Replies above your goal**: the list shows the replies at or above the coverage goal, then "{n} rarer replies (from game data)" (after 1.e4 e5 for 1…c5 it listed 29 lines, 20 of them under 1%). **Engine numbers name their source**: bundle "(from game data)", "(Lichess cloud)" or "(Stockfish)"; a finished position outside the bundle "(checkmate)" / "(stalemate)". **Missing the skipped move** at the follow-up prompt: Again, worded "OK — but your move here is X" when the move played instead is sound. `DIRECTIVES.md` §5.1 updated (1.11) |
| Q16 | Card labels and storage (after the Task 11 review) | **Cards are named by the position before your move** (the drill never hints at the answer; lessons keep the deepest name on their line). **Five stores** in version 1; `imports` comes with game import. `DIRECTIVES.md` §10 updated (1.10) |
| Q15 | Session details (after the Task 9 review) | **Stop at the first lesson that does not fit** today's new cards (lessons stay in reach order; all 111 cards of White 1.e4 + Black 1.e4 c5 in 13 days at 10 a day). **Due cap by reach** until Phase 3: more due than the session size → the most-reached due cards, shown in repertoire order (repertoire order alone starved Black: 14 due, 2 asked). `DIRECTIVES.md` §5.3 updated (1.9) |
| Q14 | What "the order does not matter" means in the drill (after Task 8) | **You play the skipped move**: after another sound order and the most played reply, the drill asks for the move you skipped; it rejoins the line and is that card's review (flag `order`); missing it is Again. (The first rule, "the reply lands on a later position of the line", almost never fires: both sides have moved the same number of times.) `DIRECTIVES.md` §5.1 updated (1.8) |
| Q13 | How the scheduler counts days and when a review is due (after the Task 7 review) | **Local day from 04:00** for FSRS's day counting (the library counts UTC days, so a session crossing 21:00 at UTC−3 could turn a 2-day interval into 7); **due today**: recall below the target by the end of your local day, in fractional days (whole 24-hour steps made cards a day late). Log replayed in time order. `DIRECTIVES.md` §5.2 updated (1.7), marked [H] for the simulator |
| Q12 | Where the advantage stop may apply (after the Task 5C review) | **Book first**: never while ECO theory continues after your move (founder: "after the main opening line, offer move sequences for each possible or mainstream answers opponents usually go for"); on the bundle (22118e3) this keeps 1.e4 Nf6 2.e5 and the Fried Liver 6.Nxf7 going (that line now stops at 9.Bxd5); with all games counted, Black's 5…e6 no longer stops (0.5991). Advantage stops at the defaults: White 1.e4 8 (65 cards), 1.d4 2 (59), Black 1.e4 c5 2 (46). Games counted are all games that reached the position; with no engine estimate, no advantage stop. `DIRECTIVES.md` §4.2 updated (1.6) |

## Decisions taken from the directives or the data (not asked)

| Decision | Basis |
|----------|-------|
| Milestone 0's list is the contract for Phase 2: the coverage goal, the daily new-card limit and the reason for each new item are built now, although §13 lists "limits" and "reasons shown" under Phase 3; Phase 3 keeps the priority score, compression, session size tuning and the accuracy check | §13 "Phase 2 → Milestone 0"; §12 Milestone 0 |
| The Practical rule fills your moves; the "my move" setting with its other three rules comes in Phase 6 | §8 (Practical is the default), §13 Phase 6 |
| Your side's moves on a picked ECO line are fixed up to the line's end; opponent deviations above the coverage goal, and positions past the line's end, take Practical moves | D4, §4.1 ("they name things; they do not choose your moves"), §4.2 |
| A new card is introduced by showing its move (assisted, not graded); its first graded review is the first unassisted try, later in the same session | §5.1 "only unassisted moves count" |
| Coverage goal default 1 in 100, `minGames` 50, new cards 10 a day, session size 10, retention 0.9; repertoire depth 12, lesson length 6, advantage stop 60% | §4.2, §4.4, §5.2, §5.3 defaults (depth and advantage from Q6) |
| Backup: export and import of one JSON file (review log, repertoire, settings) | §10 Backup |
| Win probability uses Lichess's formula: 50 + 50 × (2 / (1 + e^(−0.00368208 × cp)) − 1); mate scores count as 100 or 0 | §5.1 "Lichess's win-probability formula" |

## Detail C: Breadboard

### Places

| # | Place | Description |
|---|-------|-------------|
| P1 | Home | Today: due count, new cards left today, start a session; links to the other places |
| P2 | Opening picker | Search ECO names, choose a side, preview, add |
| P3 | Repertoire | Your cards per side with reach and the reason for each move |
| P3.1 | Line builder | Subplace of P3: walk the tree from the start or from a card; choose your move at each of your positions from the game statistics; see where the line stops |
| P4 | Drill | Board, prompt, feedback, reason panel, Wikibooks panel |
| P5 | Session summary | What was reviewed and learned; back to Home |
| P6 | Settings | Coverage goal, new cards a day, session size, retention |
| P7 | Backup | Export, import |
| P8 | Import confirmation | Modal: import replaces the data in this browser |
| P9 | About | Licences and credits (Stockfish source link, Wikibooks, Lichess data, ECO) |
| P10 | Browser storage | IndexedDB (Dexie) and the files the app ships |
| P11 | Outside services | Wikibooks API, Lichess cloud evaluation, Stockfish worker |

### UI affordances

| # | Place | Component | Affordance | Control | Wires Out | Returns To |
|---|-------|-----------|------------|---------|-----------|------------|
| U1 | P1 | home | due count, new cards left today | render | — | — |
| U2 | P1 | home | "Start session" | click | → N8, → P4 | — |
| U3 | P1 | nav | links: Openings, Repertoire, Settings, Backup, About | click | → P2, P3, P6, P7, P9 | — |
| U4 | P1 | home | data line: "Rapid, 800–999, Sep 2025 (from game data)" | render | — | — |
| U5 | P2 | picker | search box (name or ECO code) | type | → N2 | — |
| U6 | P2 | picker | results list (ECO code, name, moves) | render | — | — |
| U7 | P2 | picker | side toggle White / Black | click | → N5 | — |
| U8 | P2 | picker | preview: board with the line, cards and lessons it adds | render | — | — |
| U9 | P2 | picker | "Add to my repertoire" | click | → N16, → P3 | — |
| U10 | P3 | repertoire | card list per side: position, accepted move, ECO name, reach "about 1 in N games", reason | render | — | — |
| U11 | P3 | repertoire | card row | click | → P3.1 | — |
| U12 | P3.1 | line builder | board, the line so far, and the moves here: at your turn share at 800–999, results, evaluation, win probability, your current move marked; at the opponent's turn share and reach, below-goal replies greyed ("from game data") | render | — | — |
| U13 | P3.1 | line builder | "Make this my move" / "Also accept" / "Remove" at your turn; click a reply to follow it; "Back" | click | → N17, → N21 | — |
| U27 | P3.1 | line builder | stop marker: "Advantage: you win about X% (from game data)" / "Depth reached" / "No reply above your goal" | render | — | — |
| U14 | P4 | drill | board (chessground), earlier moves auto-played | render, move | → N9 | — |
| U15 | P4 | drill | prompt: "Your move" and the line's ECO name | render | — | — |
| U16 | P4 | drill | "Slip — try again" / "Show my move" | click | → N9 | — |
| U17 | P4 | drill | feedback: correct; "OK — but your move here is X"; "Your move here is X" | render | — | — |
| U18 | P4 | drill | reason panel for a new item: "About 1 in N games reach this position (from game data)", lesson name | render | — | — |
| U19 | P4 | drill | Wikibooks panel: excerpt, page title, page link, history link, "CC BY-SA 4.0"; or "No explanation here", nearest explained position, "from game data" line | render | — | — |
| U20 | P4 | drill | progress: cards left in this session | render | — | — |
| U21 | P5 | summary | reviewed, learned, failed; "Back home" | render, click | → P1 | — |
| U22 | P6 | settings | coverage goal N, new cards a day, session size, retention, repertoire depth, lesson length, advantage stop | type | → N15 | — |
| U23 | P7 | backup | "Export" | click | → N13 | — |
| U24 | P7 | backup | "Import" (choose file) | click | → P8 | — |
| U25 | P8 | import modal | "Replace my data" / "Cancel" | click | → N14, → P7 | — |
| U26 | P9 | about | licences, credits, Stockfish source link | render | — | — |

### Code affordances

| # | Place | Component | Affordance | Control | Wires Out | Returns To |
|---|-------|-----------|------------|---------|-----------|------------|
| N1 | P10 | web `bundle.ts` | `loadBundle()`: fetch → `DecompressionStream('gzip')` → sql.js → `OpeningData` | call | → S1 | → U4 |
| N2 | P2 | core `eco/search.ts` | `searchEco(query)` over the ECO lines (existing parser) | call | — | → U6 |
| N3 | — | core `reach.ts` | `reach(data, repertoire, minGames)` | call | — | → N5, N12 |
| N4 | — | core `practical.ts` | `practicalMove(data, key)` with reason data | call | — | → N5, U10 |
| N5 | — | core `repertoire.ts` | `buildRepertoire(data, picks, frozen, settings)` → cards, lessons | call | → N3, N4 | → S6, U8, U10 |
| N6 | — | core `grading.ts` | `gradeAttempt(state, attempt)` (§5.1 + slip rule) | call | — | → N9 |
| N7 | — | core `scheduler.ts` | `replay(log, params, now)` → card states, recall; `nextState` via ts-fsrs | call | — | → N8, U1 |
| N8 | — | core `session.ts` | `buildSession(repertoire, cardStates, log, settings, now)` → items | call | → N7 | → S8, U1, U20 |
| N9 | P4 | web `drill.ts` | drill controller: auto-play, start timer (clock in), on move → N6, → N10, → S3, retry queue → S8 | call | → N6, N10, N12, N18, N11, S3, S8 | → U14, U15, U16, U17 |
| N10 | P11 | web `evals.ts` | `evaluate(key)`: S1 → Lichess cloud → Stockfish worker; memory cache | call | — | → N9 |
| N11 | P11 | web `wikibooks.ts` | `explanationFor(key)`: S7 lookup (nearest ancestor with a page) → MediaWiki `extracts` → S4 | call | → S4 | → U19 |
| N12 | — | core `reasons.ts` | `reasonFor(card)` / `gameDataLine(key)`: "about 1 in N games", next move shares, labelled "from game data" | call | — | → U10, U18, U19 |
| N13 | P7 | web `backup.ts` | `exportAll()` → one JSON file (log, repertoire, settings, `v`) | call | → Downloads | — |
| N14 | P8 | web `backup.ts` | `importAll(file)`: check `v`, replace S2, S3, S5 | call | → S2, S3, S5 | — |
| N15 | P6 | web `settings.ts` | `saveSettings()` | call | → S5 | — |
| N16 | P2 | web `repertoire-store.ts` | `addPick(side, ecoLine)` | call | → S2 | — |
| N17 | P3.1 | web `repertoire-store.ts` | `setAccepted(key, moves)` (source `edited`) | call | → S2 | — |
| N18 | P4 | web `repertoire-store.ts` | `freeze(key, moves)` when a card is introduced (source `introduced`) | call | → S2 | — |
| N19 | P10 | web PWA | service worker: caches app, bundle, index; Stockfish at first use | observe | — | — |
| N20 | — | GitHub Actions | `deploy-pages.yml`: build `apps/web` on push to `main`, publish to GitHub Pages | trigger | — | — |
| N21 | — | core `builder.ts` | `positionView(data, rep, side, key, settings)` → the moves here with stats, which one is yours, which replies are in the tree, and where the line stops | call | — | → U12, U27 |

### Data stores

| # | Place | Store | Description |
|---|-------|-------|-------------|
| S1 | P10 | `openingData` (memory) | Positions and moves from the bundle |
| S2 | P10 | `repertoire` (IndexedDB) | Picks `{side, eco, name, pgn}`; accepted moves per position `{key, moves, source: introduced \| edited, ts}` |
| S3 | P10 | `reviewLog` (IndexedDB) | Append-only entries `{ v: 1, ts, cardKey, move, grade, assisted, flags, source: "drill" }`; flags include `slip`, `introduced` |
| S4 | P10 | `explanations` (IndexedDB) | Excerpts by page title with `lastrevid` and fetch time |
| S5 | P10 | `settings` (IndexedDB) | Coverage goal, new cards a day, session size, retention, repertoire depth, lesson length, advantage stop |
| S6 | — | repertoire view (memory) | Output of N5: cards and lessons; rebuilt when S1, S2 or S5 change |
| S7 | P10 | `wikibooks-index.json` (shipped) | Page title, position key, wikitext length, from the script |
| S8 | P4 | session (memory) | Items, current position in the item, misses in this item, cards to retry |

### Wiring diagram

```mermaid
flowchart TB
subgraph P1["P1: Home"]
  U1["U1: due / new left"]
  U2["U2: Start session"]
  U3["U3: nav links"]
  U4["U4: data line"]
end
subgraph P2["P2: Opening picker"]
  U5["U5: search"]
  U6["U6: results"]
  U7["U7: side toggle"]
  U8["U8: preview"]
  U9["U9: Add"]
  N16["N16: addPick"]
end
subgraph P3["P3: Repertoire"]
  U10["U10: card list"]
  U11["U11: card row"]
  subgraph P3_1["P3.1: Line builder"]
    U12["U12: moves here"]
    U13["U13: choose / follow / back"]
    U27["U27: stop marker"]
    N17["N17: setAccepted"]
  end
end
subgraph P4["P4: Drill"]
  U14["U14: board"]
  U15["U15: prompt"]
  U16["U16: Slip / Show"]
  U17["U17: feedback"]
  U18["U18: reason panel"]
  U19["U19: Wikibooks panel"]
  U20["U20: progress"]
  N9["N9: drill controller"]
  N18["N18: freeze"]
  S8["S8: session"]
end
subgraph P5["P5: Summary"]
  U21["U21: summary"]
end
subgraph P6["P6: Settings"]
  U22["U22: settings form"]
  N15["N15: saveSettings"]
end
subgraph P7["P7: Backup"]
  U23["U23: Export"]
  U24["U24: Import"]
  N13["N13: exportAll"]
end
subgraph P8["P8: Import confirmation"]
  U25["U25: Replace / Cancel"]
  N14["N14: importAll"]
end
subgraph P9["P9: About"]
  U26["U26: licences"]
end
subgraph core["core (pure)"]
  N2["N2: searchEco"]
  N3["N3: reach"]
  N4["N4: practicalMove"]
  N5["N5: buildRepertoire"]
  N6["N6: gradeAttempt"]
  N7["N7: replay (FSRS)"]
  N8["N8: buildSession"]
  N12["N12: reasonFor / gameDataLine"]
  N21["N21: positionView"]
  S6["S6: repertoire view"]
end
subgraph P10["P10: Browser storage"]
  N1["N1: loadBundle"]
  S1["S1: openingData"]
  S2["S2: repertoire"]
  S3["S3: reviewLog"]
  S4["S4: explanations"]
  S5["S5: settings"]
  S7["S7: wikibooks index"]
  N19["N19: service worker"]
end
subgraph P11["P11: Outside services"]
  N10["N10: evaluate"]
  N11["N11: explanationFor"]
end

U3 --> P2 & P3 & P6 & P7 & P9
U2 --> N8
U2 --> P4
U5 --> N2
N2 -.-> U6
U7 --> N5
U9 --> N16 --> S2
U9 --> P3
U11 --> P3_1
U13 --> N17 --> S2
U13 --> N21
N21 -.-> U12 & U27
S6 -.-> N21
U14 --> N9
U16 --> N9
N9 --> N6
N9 --> N10
N9 --> N11
N9 --> N12
N9 --> N18 --> S2
N9 --> S3
N9 --> S8
N6 -.-> N9
N10 -.-> N9
N9 -.-> U14 & U15 & U16 & U17
N9 --> P5
U21 --> P1
U22 --> N15 --> S5
U23 --> N13
U24 --> P8
U25 --> N14 --> S2 & S3 & S5
N1 --> S1
S1 -.-> N5 & N10 & N12
S2 -.-> N5
S5 -.-> N5 & N8
N5 --> N3 & N4
N3 -.-> N5
N4 -.-> N5
N5 -.-> S6
S6 -.-> U8 & U10 & N8
S3 -.-> N7
N7 -.-> N8
N7 -.-> U1
N8 -.-> S8
S8 -.-> U20
N12 -.-> U10 & U18 & U19
N11 --> S4
S4 -.-> N11
S7 -.-> N11
N11 -.-> U19
N1 -.-> U4

classDef ui fill:#ffb6c1,stroke:#d87093,color:#000
classDef nonui fill:#d3d3d3,stroke:#808080,color:#000
classDef store fill:#e6e6fa,stroke:#9370db,color:#000
class U1,U2,U3,U4,U5,U6,U7,U8,U9,U10,U11,U12,U13,U14,U15,U16,U17,U18,U19,U20,U21,U22,U23,U24,U25,U26,U27 ui
class N1,N2,N3,N4,N5,N6,N7,N8,N9,N10,N11,N12,N13,N14,N15,N16,N17,N18,N19,N21 nonui
class S1,S2,S3,S4,S5,S6,S7,S8 store
```

**Legend:**
- **Pink nodes (U)** = UI affordances (things users see/interact with)
- **Grey nodes (N)** = Code affordances (data stores, handlers, services)
- **Lavender nodes (S)** = Data stores
- **Solid lines** = Wires Out (calls, triggers, writes)
- **Dashed lines** = Returns To (return values, data store reads)

## Slices

Each slice ends in something the founder can open and try; each is one or more small commits on `phase-2`. The Playwright smoke test arrives with the first full drill (V4) and is extended by every later slice.

| # | Slice | Parts | Affordances | Demo |
|---|-------|-------|-------------|------|
| V1 | Live app with the bundle and ECO search | C1, C9 (search), C14 (shell), C16 | U3–U6, N1, N2, N20, S1 | Open the GitHub Pages URL, see the data line, search "Sicilian" and see the line on a board |
| V2 | Repertoire from a pick | C2, C3, C4, C8 (repertoire) | U7–U11, N3–N5, N12 (reasons), N16, S2, S6 | Add "Sicilian Defense" as Black: the card count from core (depth 12, advantage 60%, 1 in 100) in lessons, each with "about 1 in N games" and the Practical reason |
| V3 | Learn a lesson | C5 (basic), C7 (new lessons), C10, C8 (log) | U2, U14, U15, U17, U18, U20, U21, N6, N8, N9, N18, S3, S8 | Start a session, see each new move with its reason, play it back, finish the lesson; the log holds the entries |
| V4 | Reviews on schedule | C6, C7 (§5.3 items), C15 | U1, N7, N8 (due items, limits) | Move the clock forward (development clock): due cards come back as lines from the start; the smoke test runs green |
| V5 | Full grading | C5, C13 | U16, U17 (soft fail), N10 | Play a sound move that is not yours: "OK — but your move here is X"; press "Slip — try again" and get Hard |
| V6 | Wikibooks excerpts | C12 | U19, N11, S4, S7 | Drilling 1…c5 shows the Sicilian excerpt with its credit; a position with no page shows the nearest one and a "from game data" line |
| V7 | Build your lines | C11 | U12, U13, U27, N17, N21 | From the start, walk 1.e4 c5, choose 2.c3 instead of 2.Nf3, follow replies until "Advantage" or "Depth reached"; the repertoire below changes and learned moves elsewhere stay as they were |
| V8 | Settings, backup, offline → Milestone 0 | C8 (backup), C14 (settings, PWA), About | U22–U26, N13–N15, N19 | Raise the lesson length or lower the advantage stop and see the lessons change; export, clear the browser, import: everything is back; drill with the network off; the About page credits every source |
