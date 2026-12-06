# Phase 2 — Drill (Milestone 0) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The founder opens the app on GitHub Pages every day, picks openings by ECO name, and drills a repertoire filled in from the bundle, scheduled by FSRS, with a reason for every new item and a credited Wikibooks excerpt where one exists.

**Architecture:** All chess and learning logic is pure TypeScript in `packages/core` (opening data, reach, Practical move, repertoire and lessons, reasons, grading and the item runner, FSRS replay, session builder), tested first with Vitest and fast-check. `apps/web` is React 19 + Vite 8: it loads the bundle with sql.js, keeps state in IndexedDB through Dexie, draws the board with chessground, fetches Wikibooks and evaluations from the browser, and is deployed to GitHub Pages by a workflow.

**Tech Stack:** TypeScript (strict), Vitest, fast-check, chessops, ts-fsrs 6, React 19, Vite 8, Tailwind 4, @lichess-org/chessground 10.5 (the `chessground` package is deprecated on npm; founder, after Task 10), sql.js 1.17, Dexie 4, vite-plugin-pwa 2, stockfish 19 (lite single-threaded), Playwright 1.65.

**Spec:** `docs/shaping/phase-2.md` (selected shape C + W-B, breadboard, slices V1–V8, founder choices Q1–Q7) and `DIRECTIVES.md` 1.3 §4, §5.1–5.3, §6, §8, §10, §11, §12.

**Revised 2026-12-05 after Task 5** (founder choices Q5–Q7): new Tasks 5A (repertoire depth and advantage stop) and 5B (lessons by length); Task 15 becomes the step-by-step line builder; Tasks 11 and 16 carry the three new settings.

## Global Constraints

- Defaults: coverage goal 1 in **100** (setting, 10–10 000; Task 16 review); `minGames` **50** (constant, not a setting); new cards **10** a day; session size **10** due positions; retention **0.9**; ply cap **30**; repertoire depth **12** of your moves (setting, 1–15); lesson length **6** of your moves (setting, 1–12); advantage stop **60%** expected score for you at your rating (setting, 55–90; core treats a value above 100 as off, but the app has no "off", DIRECTIVES 1.15; Task 5C); Hard threshold **20 s** (≤ 20 s is fast).
- FSRS: ts-fsrs `generatorParameters({ request_retention, learning_steps: ['1m', '10m'], relearning_steps: ['10m'], enable_fuzz: false, enable_short_term: true })`, default weights.
- Win probability (Lichess): `50 + 50 × (2 / (1 + e^(−0.00368208 × cp)) − 1)` with `cp` clamped to [−1000, 1000]; mate for the side → 100, against → 0. "Sound" = win probability ≥ best − 4.
- Review log entry: `{ v: 1, ts, cardKey, move, grade, assisted, flags, source: 'drill' }`; `grade` is `'again' | 'hard' | 'good' | null` (`null` only for assisted entries: introductions and shown cards); flags used: `introduced`, `slip`, `order` (Task 12), `shown` (a learned card whose move changed, by an edit or by removing its pick (1.17), shown once with its new move, `{ grade: null, assisted: true, flags: ['shown'] }`; its schedule is kept; DIRECTIVES 1.16, Task 17). Append-only; the entry stays `v: 1`.
- `core/src` has no UI, no `node:fs`, no `Date.now()`, no `Math.random()`; time comes in as `now: number` (ms). Position keys only from `positionKey()`.
- Every data sentence on screen ends with "(from game data)". No AI-written chess text anywhere, including fixtures and test names (D5).
- Wikibooks requests: `https://en.wikibooks.org/w/api.php` with `origin=*`, header `Api-User-Agent: OpeningTrainer/0.1 (open-source chess opening trainer; https://github.com/gauerle/openchess)` (the index script sends it as `User-Agent` too), one request at a time. Credit line: "Shortened from Wikibooks:" page title (linked), history link, "CC BY-SA 4.0" (DIRECTIVES 1.12). Stubs (< 300 bytes of wikitext) are skipped.
- Lichess cloud evaluation: one request at a time; after a 429, no cloud requests for 60 s.
- No router library; hash routes `#/`, `#/openings`, `#/repertoire`, `#/drill`, `#/settings`, `#/backup`, `#/about`.
- One commit per task on `phase-2` (from `main` at `6581472`). Messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Run each task's verification and show its output before committing.

## Decisions made in this plan (for the founder's review)

- **Scope of a pick:** from the start, follow the picked line's moves up to your side's first move in the line; from there, every opponent reply above the coverage goal and your accepted move. (White picks cover all of Black's replies; a Black pick of 1.e4 c5 covers nothing after 1.d4.)
- **Two picks disagree** at one of your positions: the earlier pick wins; the picker preview names the conflict.
- **Several accepted moves:** all count as correct when drilling; only the first is followed to build the repertoire.
- **Reach and cycles:** reach is summed layer by layer (ply by ply); a move into a position first reached at an earlier ply is ignored. This removes every cycle; a transposition of a different length keeps only its shortest paths (rare in openings).
- **Lesson ends** (Q5) after `lessonLength` of your moves, or where the line stops (no reply above the goal, depth, advantage). ECO names don't end lessons; a lesson is named by the deepest ECO name on its line.
- **Lesson order:** reach descending, then id, except that a lesson never comes before the lesson holding the card its line grows from (so a lesson never waits behind one listed after it).
- **Advantage stop** (Q6, revised Q8): judged on the position after your move from the bundle only (core sees only the bundle; cloud and Stockfish are for grading): the frequency-weighted engine score over the replies played at 800–999, your game score at 800–999 from every bundle move into the position (any move order, not only tree parents; corrected after the Task 5C review, DIRECTIVES 1.6), and no covered reply below 50% for you. Never while ECO theory continues after your move (book first, Q12). The card whose move stops the line is still a card.
- **Move order** (Q9, DIRECTIVES §5.1): checked first, only for a sound move (within 4% of the engine's best). When the order matters, the slip offer still comes before the answer (DIRECTIVES 1.8). The replies are the bundle's moves from the position after your move, most games first. The order does not matter (revised Q14, DIRECTIVES 1.8) when, after the most played reply R, the line's move B at the current step brings the position to the position after your move at a later step j (or R alone reaches a later step's key); otherwise it matters (soft fail). On a hit, R is auto-played and the runner prompts for B at the off-line position (a `follow-up` prompt, timed on its own); playing B logs the current card graded by the usual rules with flag `order` and the item continues after step j's move; any other move logs Again for the current card (flag `order`) and the line's move is shown. Cards of yours between the current step and j are not graded. Steps skipped in between are not graded; due cards among them stay due. Soundness uses the bundle in Task 12 and the full chain (bundle, cloud, Stockfish) from Task 13.
- **Practical evaluation** (Q8, Q10, Q11): Task 5C builds the blended model the spike recommends (founder: "build blend"), with the fitted curve and m pinned in core until the pipeline writes them to the bundle.
- **Line builder** (Q7): replies below the coverage goal are shown greyed and can't be followed (a move chosen there would make no card). Choosing a move there is the same as editing: source `edited`, and a learned card keeps its key and history.
- **Lessons wait** while their line has a card of yours not yet introduced; lessons don't split unless the daily limit is smaller than the lesson.
- **A new lesson** is shown move by move (assisted, logged with grade `null` and flag `introduced`), then quizzed unassisted after all of the session's lessons have been shown; that quiz is each card's first graded review.
- **Session order:** due reviews (in repertoire order), lesson introductions, lesson quizzes, then retries of cards failed this session (not recorded), then learning-step cards that have fallen due.
- **No fuzz** in FSRS, so intervals are reproducible.
- **Reason wording beyond the plan** (Task 6): "almost every game" when the reach rounds to 1 in 1; "No games with this move at {band}[, engine X] (from game data)" for an introduced move not in the bundle; "under 1%" for a share above 0 that rounds to 0%; evaluations rounded half away from zero, with "0.0" unsigned.

## Review Focus

1. The server may send the bundle already decompressed (`Content-Encoding: gzip`): the loader must check the gzip magic bytes `1f 8b` and accept raw SQLite too. Test in Task 9.
2. Two picks on the same side that share early moves (e.g. Italian and Ruy Lopez) build one tree without duplicate cards. Test in Task 4.
3. An import file from another app, an older `v`, or a corrupt JSON must leave the existing data untouched. Test in Task 16.
4. A position with no evaluation anywhere (bundle, cloud and Stockfish all fail or are offline) still grades Again and shows the neutral "Your move here is X". Test in Task 13.
5. A card whose accepted move is edited after it was learned keeps its review history (same key) and is drilled on the new move. Test in Task 15.

## File map

```
packages/core/src/
  opening-data.ts     OpeningData types, openingDataFromRows(), winPercent(), Side
  practical.ts        practicalMove()
  repertoire.ts       buildRepertoire(): reach + cards
  lessons.ts          splitLessons()
  builder.ts          positionView() for the line builder
  reasons.ts          aboutOneIn(), formatEval(), reasonText(), gameDataLine()
  scheduler.ts        LogEntry, applyEntry(), appendEntry(), replay(), isDue(), recall()
  grading.ts          gradeCorrect(), isSound()
  runner.ts           item runner (pure reducer)
  session.ts          buildSession(), learningItems()
  eco/search.ts       searchEco()
  index.ts            (modify) exports
packages/core/scripts/wikibooks-index.ts   builds data/wikibooks/index.json
packages/core/test/   one *.test.ts per module; opening-fixture.ts; bundle-data.ts
data/wikibooks/index.json
apps/web/
  index.html, vite.config.ts, playwright.config.ts, package.json   (modify)
  scripts/copy-stockfish.mjs
  src/main.tsx, App.tsx, routes.ts, clock.ts
  src/data/bundle.ts, db.ts, repertoire-store.ts, settings.ts, backup.ts
  src/services/wikibooks.ts, evals.ts, stockfish.ts
  src/ui/Board.tsx, Home.tsx, Openings.tsx, Repertoire.tsx, LineBuilder.tsx,
         Drill.tsx, Summary.tsx, Settings.tsx, Backup.tsx, About.tsx, WikibooksPanel.tsx
  src/*.test.ts       Vitest for the pure web helpers
  e2e/drill.spec.ts
.github/workflows/deploy-pages.yml
```

---

### Task 1: Record the founder's decisions

**Files:**
- Modify: `DIRECTIVES.md` (header, §5.1, §10)
- Modify: `CLAUDE.md` (stack: what Phase 2 installs; layout: `data/wikibooks/`, `apps/web` description; commands: `pnpm --filter @opening-trainer/web dev`, `… e2e`)
- Add: `docs/shaping/phase-2.md`, this plan

- [ ] **Step 1:** `DIRECTIVES.md` → version 1.2, 2026-12-05, "Changes in 1.2: slip button in grading (§5.1); GitHub Pages hosting until Cloudflare (§10); `picks` store (§10)". §5.1: add under the grade table: "**Slip:** after a move that is not accepted, and before the answer is shown, you can say it was a slip (misclick or lapse of attention) and try once more. A correct retry is Hard, a second miss is Again; the entry carries the `slip` flag. A slip does not make later cards in the item Hard (founder, 2026-12-05)." §10 Hosting: "GitHub Pages until the public version; then Cloudflare Pages." §10 Storage: add `picks` (the ECO lines you chose) next to `repertoire` (accepted moves per position).
- [ ] **Step 2:** Run `pnpm test` → all pass (docs only).
- [ ] **Step 3: Commit** `docs: Phase 2 shaping, plan and founder decisions (DIRECTIVES 1.2)`

### Task 2: Opening data from the bundle

**Files:** Create `packages/core/src/opening-data.ts`, `packages/core/test/opening-data.test.ts`, `packages/core/test/bundle-data.ts`, `packages/core/test/opening-fixture.ts`. Modify `packages/core/package.json` (devDependency `sql.js@1.17.0`), `src/index.ts`.

**Interfaces — Produces:**
```ts
export type Side = 'white' | 'black';
export interface Evaluation { cp?: number; mate?: number; depth: number } // White's view
export interface MoveStat { uci: string; san: string; to: PositionKey; games: number; white: number; draws: number; black: number }
export interface PositionStat { key: PositionKey; games: number; evaluation?: Evaluation; moves: MoveStat[] } // moves: games desc, then uci asc
export interface OpeningData { meta: Readonly<Record<string, string>>; positions: ReadonlyMap<PositionKey, PositionStat> }
export type PositionRow = [key: string, games: number, cp: number | null, mate: number | null, depth: number | null];
export type MoveRow = [from: string, uci: string, san: string, to: string, games: number, white: number, draws: number, black: number];
export function openingDataFromRows(meta: [string, string][], positions: PositionRow[], moves: MoveRow[]): OpeningData;
export function winPercent(e: Evaluation, side: Side): number;
export function sideToMove(key: PositionKey): Side;
```
Test helpers (test-only): `loadBundleData(): OpeningData` (reads `data/bundles/2025-09-800-rapid.sqlite.gz` with `node:zlib` + sql.js); `fixtureData(entries: { line: string[]; san: string; games: number; cp?: number; mate?: number }[]): OpeningData` — replays `line` from the start with `keyAfterMoves`, adds the move with its target; `cp`/`mate` set the target position's evaluation (depth 30).

- [ ] **Step 1: Failing tests**
```ts
test('win percent follows the Lichess formula', () => {
  expect(winPercent({ cp: 0, depth: 1 }, 'white')).toBeCloseTo(50, 2);
  expect(winPercent({ cp: 100, depth: 1 }, 'white')).toBeCloseTo(59.1, 1);
  expect(winPercent({ cp: 100, depth: 1 }, 'black')).toBeCloseTo(40.9, 1);
  expect(winPercent({ cp: 2000, depth: 1 }, 'white')).toBeCloseTo(97.54, 2); // clamped to 1000
  expect(winPercent({ mate: 3, depth: 1 }, 'white')).toBe(100);
  expect(winPercent({ mate: -2, depth: 1 }, 'white')).toBe(0);
});
test('rows become positions with sorted moves; missing depth means no evaluation', ...); // two moves 10 and 30 games → order [30, 10]; row with depth null → evaluation undefined
test('the committed bundle loads whole', () => {
  const data = loadBundleData();
  expect(data.positions.size).toBe(72332);
  expect([...data.positions.values()].reduce((n, p) => n + p.moves.length, 0)).toBe(110074);
  const start = data.positions.get(positionKey(Chess.default()))!;
  expect(start.games).toBe(1271577);
  expect(start.moves[0]).toMatchObject({ san: 'e4', games: 654408 });
});
```
- [ ] **Step 2:** `pnpm --filter @opening-trainer/core test opening-data` → FAIL (module missing).
- [ ] **Step 3:** Implement. `sideToMove` reads the key's second field.
- [ ] **Step 4:** Same command → PASS; `pnpm --filter @opening-trainer/core typecheck` clean.
- [ ] **Step 5: Commit** `feat(core): opening data from the bundle and win probability`

### Task 3: Practical move

**Files:** Create `packages/core/src/practical.ts`, `test/practical.test.ts`.

**Interfaces — Produces:**
```ts
export interface MoveReason { uci: string; san: string; games: number; share: number; evaluation?: Evaluation;
  rule: 'practical' | 'popular-no-eval' | 'pick' | 'edited' | 'introduced' }
export function practicalMove(data: OpeningData, key: PositionKey): MoveReason | undefined;
```
Rule: among moves whose target has an evaluation, keep those with `winPercent(target, mover) ≥ best − 4`; choose most games, then smaller `uci`. No move with an evaluation → most games (`popular-no-eval`). `share = games / Σ games` of the position.

- [ ] **Step 1: Failing tests** (fixture after 1.e4: c5 500 games cp 30, e5 400 cp 25, Nc6 900 cp 120)
```ts
test('most played sound move', () => expect(practicalMove(d, afterE4)).toMatchObject({ san: 'c5', rule: 'practical', share: 500 / 1800 }));
test('unsound popular move is skipped', ...); // Nc6 (900) is 39.1% for Black vs best 47.7% → excluded
test('no evaluations: most played', ...);     // same counts, no cp → Nc6, 'popular-no-eval'
test('equal games: smaller uci wins', ...);
test('unknown position: undefined', ...);
```
- [ ] **Steps 2–4:** run → FAIL; implement; run → PASS.
- [ ] **Step 5: Commit** `feat(core): Practical move choice`

### Task 4: Repertoire and reach

**Files:** Create `packages/core/src/repertoire.ts`, `test/repertoire.test.ts`, `test/repertoire.property.test.ts`.

**Interfaces — Consumes:** Task 2, Task 3, `EcoGraph` (existing). **Produces:**
```ts
export interface Pick { id: number; side: Side; eco: string; name: string; sans: string[] }
export interface AcceptedEntry { key: PositionKey; moves: string[]; source: 'introduced' | 'edited' } // uci
export interface RepertoireSettings { coverage: number; minGames: number }
export interface Card { key: PositionKey; side: Side; accepted: string[]; reason: MoveReason; reach: number; ply: number;
  path: { uci: string; san: string }[]; name: string; pickId: number } // pickId: scope owner, the smallest pick id whose scope reaches the card
// MoveReason (Task 3) gains `pickId?: number`, set when rule is 'pick': the id of the pick whose line set the move.
// Conflict: a pick whose line move at a card is not among the card's accepted moves; `kept` is the earlier pick
// that set the move, or 'accepted' when an accepted entry (learned or edited move) decides it.
export interface Conflict { pickId: number; key: PositionKey; kept: { pickId: number } | 'accepted' }
// Reach and parents are per side: a position can be a card in one side's tree and an opponent position in the other's.
// `cards` stays one map: a card is a position where you are to move, so White and Black cards never share a key.
export interface SideTree { reach: ReadonlyMap<PositionKey, number>; parents: ReadonlyMap<PositionKey, { from: PositionKey; uci: string; san: string }[]> }
export interface Repertoire { cards: ReadonlyMap<PositionKey, Card>; sides: Readonly<Record<Side, SideTree>>;
  conflicts: Conflict[] }
export function buildRepertoire(data: OpeningData, eco: EcoGraph, picks: readonly Pick[],
  accepted: ReadonlyMap<PositionKey, AcceptedEntry>, settings: RepertoireSettings): Repertoire;
```
Algorithm (per side, picks in `id` order): layers by ply from the start (reach 1) up to ply 30. At your turn: move = the first legal `accepted` move (normalised to standard UCI; illegal ones skipped; none left → as if no entry), else the pick's next move while still on the pick's line, else `practicalMove`; no move → no card; the first accepted move carries the full reach to its target. At the opponent's turn: skip if Σ games < `minGames`; before the pick's first move of yours, follow only the line's move (at its frequency); after it, every move, reach × games / Σ. Sum arrivals per position; drop positions below `1 / coverage`; ignore moves into positions first reached at an earlier ply. A position dropped below the goal at ply k may come back at ply k+2 with only its deeper arrivals (the review measured 0 of these on the real bundle). Picks none of whose moves replay are ignored. `path` follows, from each position, the parent edge contributing the most reach (parent reach × probability of the move; ties: smaller uci). `name` = name of the deepest node on `path` (including the card) with `eco.nodes.get(k)?.opening`. White and Black cards are keyed apart only by position (a position belongs to one side: the side to move).

- [ ] **Step 1: Failing tests** (fixtures; `eco` = real graph from `loadVendoredEco()`)
```ts
test('opponent replies below the goal are left out', ...); // White pick 1.e4; after 1.e4: c5 600, e5 300, a6 100; coverage 5 → cards: start (1), 1.e4 c5 (0.6), 1.e4 e5 (0.3); no 1.e4 a6 card
test('a reply needs minGames behind it', ...);            // minGames 2000 > 1000 → only the start card
test('transpositions add up', ...);                         // 1.d4 Nf6 (0.6) 2.c4 e6 (0.5) and 1.d4 e6 (0.4) 2.c4 Nf6 (1.0) → reach 0.7
test('a cycle back to the start is ignored', ...);          // 1.Nf3 Nf6 2.Ng1 Ng8 → start reach stays 1
test('a Black pick covers only its line before your first move', ...); // pick 1.e4 c5 vs 1.e4 0.7 / 1.d4 0.3 → card after 1.e4, none after 1.d4
test('accepted entries win over picks', ...);               // start accepted ['d2d4'] with pick 1.e4 → repertoire follows 1.d4
test('the earlier pick wins a conflict and it is reported', ...);
test('two picks sharing moves give one card per position', ...); // Italian + Ruy Lopez: card after 1.e4 e5 2.Nf3 Nc6 appears once with both continuations below it
test('cards are named by the deepest ECO line on their path', ...); // card after 1.e4 c5 → 'Sicilian Defense'
test('real bundle: White after 1.e4 at 1 in 100', ...);     // pick B00 King's Pawn Game; record the card count in the test; it must be between 40 and 90 (F3 prototype: 63; built: 64 = the start card + 63; on the rebuilt bundle, evaluation fix e71c155: 67 = the start card + 66)
```
Property test (§14, fast-check, seed from `test/seed.ts`): for the real bundle, a White pick of 1.e4 or 1.d4 or a Black pick of 1.e4 c5, and coverage in [20, 500], every position in `sides[side].reach` other than the start has reach = Σ over its `sides[side].parents` of (parent reach × probability of that move), where your move's probability is 1 and an opponent move's is games / Σ; and every card's reach ≥ 1 / coverage. Also: every followed move from a tree position at ply k into a tree position at ply k+1 is in that position's `parents`, and the followed moves into a position outside the tree (or one that enters it later) sum, per layer, to a reach below the goal.
- [ ] **Steps 2–4:** run → FAIL; implement; run → PASS (`FC_SEED=42` as well).
- [ ] **Step 5: Commit** `feat(core): repertoire from picks with reach over transpositions`

### Task 5: Lessons

**Files:** Create `packages/core/src/lessons.ts`, `test/lessons.test.ts`.

**Interfaces — Produces:**
```ts
export interface Lesson { id: string; side: Side; name: string; cards: PositionKey[]; reach: number } // cards in line order; reach = the first card's reach
export function splitLessons(rep: Repertoire, nameAt: (key: PositionKey) => string | undefined): Lesson[]; // ordered by reach desc, then id
```
A lesson starts at a card with no lesson whose nearest card ancestor on `path` already has one (or the first card), and follows, from each card, the child card with the most reach. It ends after card *c* when the position after *c*'s move or the next position on the line has a name, when no reply is above the goal, or at 6 cards. `id` = `${side}:${firstCardKey}`; `name` = the deepest name met in the lesson, else the first card's `name`. A card or lesson whose name is `''` (the start position) shows the fixed label "Starting position".

- [ ] **Step 1: Failing tests** (stub `nameAt`)
```ts
test('a lesson stops at a named position', ...);
test('a lesson stops at six of your moves', ...);   // 9-move line, no names → lessons of 6 and 3
test('a lesson stops where no reply is above the goal', ...);
test('side branches become their own lessons, ordered by reach', ...);
```
- [ ] **Steps 2–4:** run → FAIL; implement; run → PASS.
- [ ] **Step 5: Commit** `feat(core): lessons by the §5.3 end rule`

Done in `31b1023`. Its end rule (stop at the first named position) gave 62–78% one-card lessons on the real bundle; the founder replaced it (Q5), see Task 5B.

### Task 5A: Repertoire depth and advantage stop

**Files:** Modify `packages/core/src/repertoire.ts`, `test/repertoire.test.ts`, `test/repertoire.property.test.ts`.

**Interfaces — Produces** (changes to Task 4):
```ts
export interface RepertoireSettings { coverage: number; minGames: number; depth: number; advantageStop: number } // depth: your moves (1–15); advantageStop: win % for you (> 100 = off)
// Card gains: stop?: 'depth' | 'advantage' — set when no replies are followed after this card's move for that reason ('advantage' wins when both apply).
```
Rule: a card at ply p is your move number ⌊p/2⌋ + 1; after your `depth`-th move, no replies are followed. After your move into position T, if T's evaluation (bundle, else `terminalEvaluation`) gives `winPercent(e, side) ≥ advantageStop`, no replies are followed from T. T stays in `sides[side].reach`. Everything else is as in Task 4.

- [ ] **Step 1: Failing tests** (fixtures; existing tests pass `depth: 15, advantageStop: 101` and keep their numbers)
```ts
test('depth 1 gives only your first move', ...);           // White pick 1.e4 → one card (the start), stop 'depth'; Black pick 1.e4 c5, depth 1 → one card (after 1.e4)
test('depth 2 gives two of your moves', ...);              // cards at ply 0 and 2 only
test('a line stops after a move that reaches the advantage', ...); // 1.e4 e5 2.Nf3 target cp 200, advantageStop 60 → card after 1.e4 e5 has stop 'advantage', no cards below it
test('the advantage is measured for your side', ...);      // same position, Black repertoire: cp 200 is 32.4% for Black (67.6% for White) → the line goes on
test('a position with no evaluation never stops a line', ...);
test('real bundle at the defaults', ...);                  // depth 12, advantageStop 60, coverage 100: record card counts for White 1.e4, White 1.d4, Black 1.e4 c5, and how many cards have each stop
```
Property test: the completeness and exclusion checks skip moves that the stop rules don't follow; add: no card's move number exceeds `depth`, and no tree position has a parent edge out of a position after a card with `stop`.
- [ ] **Steps 2–4:** run → FAIL; implement; run → PASS (`FC_SEED=42` as well), typecheck.
- [ ] **Step 5: Commit** `feat(core): repertoire depth and advantage stop (§4.2)`

### Task 5B: Lessons by length

**Files:** Modify `packages/core/src/lessons.ts`, `src/eco/graph.ts`, `src/repertoire.ts` (use the shared name helper), `src/index.ts`, `test/lessons.test.ts`.

**Interfaces — Produces** (replaces Task 5's):
```ts
export function ecoNameAt(eco: EcoGraph): (key: PositionKey) => string | undefined; // the name of the ECO line ending exactly at key; '' counts as no name
export function splitLessons(rep: Repertoire, nameAt: (key: PositionKey) => string | undefined, lessonLength: number): Lesson[];
```
A lesson starts as in Task 5 and follows, from each card, the child card with the most reach (ties: smaller reply uci). It ends after `lessonLength` cards or when no child card follows. `name` = the deepest name among the lesson's card positions and the positions after their moves, else the first card's `name` (`''` → the UI shows "Starting position"). Order: reach descending, then id; then move any lesson that would come before the lesson holding its first card's parent card to just after it. `repertoire.ts` uses `ecoNameAt` for card names. From the Task 5 review: remove the `compare(c.key, b.key)` fallback (it can't decide), and the `console.info` in the measurement test.

- [ ] **Step 1: Failing tests** (stub `nameAt`)
```ts
test('a named position does not end a lesson', ...);       // 4-card line with a name after card 2 → one lesson of 4, named by the deepest name
test('a lesson stops at lessonLength', ...);               // 9-card line, length 6 → 6 and 3; length 4 → 4, 4, 1
test('a lesson stops where the line stops', ...);          // card with stop 'advantage' ends the lesson
test('equal followers: the smaller reply uci is followed', ...);
test('a lesson never comes before the lesson it grows from', ...); // child lesson with higher reach than its parent lesson → listed after it
test('real bundle at the defaults', ...);                  // record lesson counts and sizes for the three picks of Task 5A
```
Property (real bundle, 20 runs, lessonLength in [1, 12]): every card in exactly one lesson; 1 ≤ size ≤ lessonLength; each next card is the previous card's most-reached child; a lesson shorter than `lessonLength` ends at a card with no child card; order rule holds.
- [ ] **Steps 2–4:** run → FAIL; implement; run → PASS (`FC_SEED=42` as well), typecheck.
- [ ] **Step 5: Commit** `feat(core): lessons by length (§5.3, DIRECTIVES 1.3)`

### Task 5C: Advantage stop by expected score at your rating (blended model)

From the spike (`docs/shaping/spike-practical-evaluation.md`, findings and recommendation; founder: "build blend").

**Files:** Create `packages/core/src/practical-eval.ts`, `test/practical-eval.test.ts`, `packages/core/data/practical/SOURCE.md`. Modify `src/repertoire.ts` (`lineStop`), `src/index.ts`, `test/repertoire.test.ts`, `test/repertoire.property.test.ts`, `test/lessons.test.ts` (recorded numbers only).

**Interfaces — Produces:**
```ts
export interface PracticalModel { band: string; timeControl: string; cpClamp: number;
  k: readonly [number, number, number, number];          // per cp, plies 1–10, 11–20, 21–30, 31+ (31–40's k beyond 40)
  intercept: Readonly<Record<Side, number>>;             // by side to move
  m: number; source: string }
export const PRACTICAL_800_999_RAPID: PracticalModel;    // pinned from run 47579777919 (meta JSON in the spike report, Q6.1)
export const PRACTICAL_MODELS: readonly PracticalModel[];
export function practicalModelFor(meta: OpeningData['meta']): PracticalModel | undefined; // by meta rating_band and time_control; undefined → advantage stop off
export function expectedScore(model: PracticalModel, e: Evaluation, toMove: Side, ply: number): number; // 0–1 for the side to move; cp clamped; mate → ±cpClamp
export interface PracticalEstimate {
  prior?: number; priorFrom: 'replies' | 'own' | 'none';  // your expected score from the engine side
  games: number; points: number;                          // games at your rating that reached the position by your moves; your wins + draws/2
  expected?: number;                                      // (m × prior + points) / (m + games); with no prior: undefined (no advantage stop; DIRECTIVES 1.6)
  refutedBy: string[];                                    // covered replies (uci) below 0.5 for you, or without an evaluation
  stops: boolean }
export interface PracticalSettings { coverage: number; minGames: number; advantageStop: number } // a RepertoireSettings has them
export function practicalEstimate(data: OpeningData, model: PracticalModel, side: Side, key: PositionKey, ply: number, reach: number,
  settings: PracticalSettings): PracticalEstimate;               // games and points: every bundle move into key (DIRECTIVES 1.6)
```
`key` is the position after your move (opponent to move, at `ply`). Prior from replies: replies with Σ games ≥ `minGames`, those whose target has an evaluation (bundle, else `terminalEvaluation`) holding ≥ half the games; each scored `expectedScore(model, eval, side, ply + 1)`, weighted by games. Else the position's own evaluation: `1 − expectedScore(model, eval, opponent, ply)`. Else no prior. Points from every bundle move into `key` (`white/draws/black` for your side), whatever the move order (DIRECTIVES 1.6). Covered reply: `reach × games/Σ ≥ 1/coverage` with Σ ≥ `minGames`. `stops` = checkmate delivered by you, or (`expected ≥ advantageStop / 100` and `refutedBy` empty); `practicalEstimate` reads the bundle only. `advantageStop > 100` is off before any work. `lineStop` returns `'advantage'` for a checkmate you deliver (with or without a model), else when there is no ECO theory after `key` (`eco.nodes.get(key)?.edges.length` is 0 or the key is not in the graph: book first, DIRECTIVES 1.6, checked in `repertoire.ts`) and `stops`. The model is chosen by the bundle's `meta` band and time control; with no pinned model for them, only a checkmate stops. `SOURCE.md` records the run, the commit of the analysis and the values, like `data/eco/SOURCE.md`.

- [ ] **Step 1: Failing tests** (fixtures; expected values computed in the test from the model, not hard-coded)
```ts
test('expectedScore matches the pinned curve', ...);                  // cp 0 / 100 / 300 at ply 5 and 25 for both sides vs the spike's Q2.3 shape: monotone, side-to-move intercept applied, clamp at 1000, mate → clamp
test('the prior averages the replies people play', ...);              // replies 80/20 with known evals → prior = weighted expectedScore
test('few games: the engine leads; many games: the games lead', ...); // same prior; 10 games at 100% vs 1000 games at 52% → expected moves toward the games as m says
test('a covered refutation keeps the line going', ...);
test('a rare refutation below the goal does not', ...);
test('replies with too few evaluated games fall back to the own evaluation', ...);
test('no evaluation and few games: no stop', ...);
test('a checkmate you deliver always stops', ...);
test('real bundle at the defaults', ...);                             // re-record the counts and stops of the three picks; record each 'advantage' card's PracticalEstimate
```
Property: a card has stop `'advantage'` exactly when its target is a checkmate you deliver, or has no ECO theory after it and `practicalEstimate` on it `stops`; for every other card whose target's replies are followed, neither holds.
- [ ] **Steps 2–4:** run → FAIL; implement; run → PASS (`FC_SEED=42` as well), typecheck.
- [ ] **Step 5: Commit** `feat(core): advantage stop by expected score at your rating (§4.2, blended model)`

Later (not Phase 2): the pipeline writes the fitted model to the bundle's `meta` (`practical_eval`) on each build, and core prefers it to the pinned one.

### Task 6: Reasons and game-data lines

**Files:** Create `packages/core/src/reasons.ts`, `test/reasons.test.ts`.

**Interfaces — Produces:**
```ts
export function aboutOneIn(reach: number): string;           // N = round(1/reach) below 20, else 2 significant digits; a phrase, shown inside a sentence ending "(from game data)"; RangeError when !(reach > 0)
export function formatEval(e: Evaluation): string;           // White's view, one decimal
export function bandLabel(meta: OpeningData['meta']): string; // "rapid, 800–999"
export function reasonText(r: MoveReason, meta: OpeningData['meta'], picks: readonly Pick[]): string; // picks: to name reason.pickId
export function nameLabel(name: string): string;              // '' → "Starting position", else the name
export function gameDataLine(data: OpeningData, key: PositionKey, ply: number): string | undefined;
```
- [ ] **Step 1: Failing tests**
```ts
expect(aboutOneIn(1)).toBe('every game');
expect(aboutOneIn(0.25)).toBe('about 1 in 4 games');
expect(aboutOneIn(0.0137)).toBe('about 1 in 73 games');
expect(aboutOneIn(0.00313)).toBe('about 1 in 320 games');
expect(formatEval({ cp: 23, depth: 1 })).toBe('+0.2');
expect(formatEval({ cp: -150, depth: 1 })).toBe('−1.5');
expect(formatEval({ mate: 3, depth: 1 })).toBe('#3');
expect(formatEval({ mate: -2, depth: 1 })).toBe('#-2');
expect(reasonText({ uci: 'c7c5', san: 'c5', games: 500, share: 0.28, evaluation: { cp: 30, depth: 30 }, rule: 'practical' }, meta, picks))
  .toBe('Played in 28% of games at rapid, 800–999, engine +0.3 (from game data)');
expect(gameDataLine(d, afterE4, 1)).toBe('Next move at your level: 1…c5 in 28% of games (from game data)');
```
`reasonText` for `popular-no-eval` drops the engine part; for `pick` → "From the line you picked: {name}" (the pick is `reason.pickId`, looked up in `picks`; not found → "From the line you picked"); for `edited` → "Your choice"; for `introduced` → the same text as `practical` (or `popular-no-eval` when there is no evaluation), from the bundle numbers in the reason. A card or lesson whose name is `''` (the start position) shows the fixed label "Starting position": `nameLabel`, used by every screen that shows a card or lesson name.
- [ ] **Steps 2–4:** run → FAIL; implement; run → PASS.
- [ ] **Step 5: Commit** `feat(core): reasons and data lines labelled "from game data"`

### Task 7: Scheduler (FSRS replay)

**Files:** Create `packages/core/src/scheduler.ts`, `test/scheduler.test.ts`, `test/scheduler.property.test.ts`. Modify `packages/core/package.json` (dependency `ts-fsrs@^6.0.1`).

**Interfaces — Produces:**
```ts
export type Grade = 'again' | 'hard' | 'good';
export interface LogEntry { v: 1; ts: number; cardKey: PositionKey; move: string; grade: Grade | null; assisted: boolean; flags: string[]; source: 'drill' }
export interface CardState { key: PositionKey; introducedAt: number; fsrs?: import('ts-fsrs').Card }
export interface SchedulerSettings { retention: number; dayStartOffset: number } // ms after UTC midnight at which your local day starts: ((4·60 + new Date().getTimezoneOffset()) mod 1440) minutes, e.g. 7 h at UTC−3 (DIRECTIVES 1.7)
export function applyEntry(states: ReadonlyMap<PositionKey, CardState>, e: LogEntry, s: SchedulerSettings): Map<PositionKey, CardState>; // in-order use only: RangeError for a graded entry older than its card's last review
export function appendEntry(states: ReadonlyMap<PositionKey, CardState>, log: readonly LogEntry[], e: LogEntry, s: SchedulerSettings): Map<PositionKey, CardState>; // states = replay(log); returns exactly replay([...log, e])
export function replay(log: readonly LogEntry[], s: SchedulerSettings): Map<PositionKey, CardState>;
export function isDue(state: CardState, now: number, s: SchedulerSettings): boolean;
export function recall(state: CardState, now: number): number | undefined; // undefined before the first grade
```
`grade: null` with flag `introduced` creates the state (no FSRS card yet; due at once). The first graded entry starts from `createEmptyCard(introducedAt)`. Due: no FSRS card → due; Learning/Relearning → `now ≥ due`; Review → recall at the end of the local day holding `now` < `retention` (due today, DIRECTIVES 1.7). Every time given to ts-fsrs is shifted by −`dayStartOffset`, so its UTC days are your local days from 04:00. `recall` uses fractional elapsed days (FSRS-6 forgetting curve, the card's stability), not the library's whole-day `retrievability`. `replay` applies entries in stable `ts` order. `applyEntry` is for entries in time order: a graded entry older than its card's last review throws a `RangeError` ("entry older than the card's last review; use appendEntry or replay"). `appendEntry(states, log, e)` (with `states = replay(log)`) always returns `replay([...log, e])`: `applyEntry` when `e.ts` is at or after every ts in `log` (an equal ts goes last, as in the stable sort), otherwise a full replay, so entries written out of order never break or reorder the schedule (DIRECTIVES 1.7). The legacy synchronous ts-fsrs API (FSRS-6) is kept for Phase 2 (deprecated, kept by the library for compatibility; FSRS-7 would be a scheduling change needing the simulator). Assisted entries with a grade never occur (runner guarantees); `replay` ignores `assisted: true` entries other than introductions.

- [ ] **Step 1: Failing tests**
```ts
test('an introduced card is due before its first grade', ...);
test('good on a new card waits for the 10-minute step', ...); // intro t0, good t0+60s → not due at +9 min, due at +10 min (from the grade)
test('again on a review card relearns in 10 minutes', ...);
test('higher retention gives a shorter review interval', ...); // same log, 0.9 vs 0.95
```
Property (fast-check): random logs over 3 keys with increasing `ts` → `replay(log)` deep-equals `log.reduce(applyEntry)`, and `replay(prefix)` then applying the rest equals `replay(log)` for every split point. For random logs (unsorted included) and a random new entry, `appendEntry(replay(log), log, e)` deep-equals `replay([...log, e])` and never throws.
- [ ] **Steps 2–4:** run → FAIL; implement; run → PASS.
- [ ] **Step 5: Commit** `feat(core): FSRS card state rebuilt from the review log`

### Task 8: Grading and the item runner

**Files:** Create `packages/core/src/grading.ts`, `src/runner.ts`, `test/grading.test.ts`, `test/runner.test.ts`.

**Interfaces — Produces:**
```ts
export function gradeCorrect(o: { seconds: number; earlierMissInItem: boolean; afterSlip: boolean }): 'good' | 'hard';
export function isSound(best: Evaluation, played: Evaluation, mover: Side): boolean;
export type StepMode = 'auto' | 'check' | 'due' | 'new';
export interface ItemStep { key: PositionKey; uci: string; san: string; mine: boolean; mode: StepMode; accepted: string[] }
export interface Item { kind: 'review' | 'lesson-intro' | 'lesson-quiz' | 'retry' | 'learning'; side: Side; steps: ItemStep[]; lessonId?: string }
export type Effect =
  | { kind: 'auto'; uci: string }
  | { kind: 'prompt'; key: PositionKey; mode: StepMode | 'follow-up' } // follow-up: the move you skipped, asked off the line (DIRECTIVES 1.8)
  | { kind: 'show'; key: PositionKey; uci: string }        // introduction: the move to play
  | { kind: 'ask-slip'; key: PositionKey; played: string } // offer "Slip — try again" / "Show my move"
  | { kind: 'reveal'; key: PositionKey; played: string; accepted: string[] }
  | { kind: 'line'; key: PositionKey }                     // another accepted move was played: put the board on the line's position `key` (after the line's move) before the next `auto`
  | { kind: 'order'; key: PositionKey; played: string; matters: boolean; replies: OrderReply[] }
  | { kind: 'log'; entry: LogEntry } | { kind: 'retry-later'; key: PositionKey } | { kind: 'done' };
export interface RunnerState { /* item, index, promptAt, missedInItem, slipAt?, awaitingAnswer, missed?, revealed, followUp? */ }
export function startItem(item: Item, now: number): { state: RunnerState; effects: Effect[] };
export function playMove(s: RunnerState, played: string, now: number, order?: OrderResult): { state: RunnerState; effects: Effect[] }; // played is read as standard UCI at the waiting position (e1h1 → e1g1); a move not legal there is ignored
export function currentPrompt(s: RunnerState): { key: PositionKey; mode: StepMode | 'follow-up' } | undefined; // the position waiting for your move (the off-line one for a follow-up)
// Move order (DIRECTIVES 1.8 §5.1), worked out by the caller before playMove (soundness may need an async evaluation):
export interface OrderReply { uci: string; san: string; share: number; backInLine: boolean; rejoin?: 'direct' | 'follow-up' } // share over the in-band moves at your rating; rejoin: the reply reaches a later step of yours (direct), or the move you skipped after it does (follow-up)
export interface OrderHit { reply: string; index: number; followUp?: { key: PositionKey; uci: string } } // the most played reply leads back: index = the later step j; followUp = the skipped move and the off-line position it is asked at
export interface OrderResult { sound: boolean; after: PositionKey; replies: OrderReply[]; hit?: OrderHit } // after: the position after the played move (its evaluation goes to isSound)
export function orderResult(data: OpeningData, steps: readonly ItemStep[], index: number, played: string, sound: boolean): OrderResult; // RangeError when played is not legal at steps[index]
export function answerSlip(s: RunnerState, slip: boolean, now: number): { state: RunnerState; effects: Effect[] };
```
Rules: `auto` steps play themselves. `new`: show the move; playing it logs `{ grade: null, assisted: true, flags: ['introduced'] }`, other moves log nothing. `due`: accepted → log `gradeCorrect(...)` (thinking time from the prompt); not accepted → `ask-slip` once per card; slip → prompt again, retry graded with `afterSlip: true`, a second miss → Again with flag `slip`; show → log Again, `reveal`, `retry-later`, set `missedInItem`. Before `ask-slip`, a `due` or `check` card looks at `order` (when given and `sound`, i.e. within 4% of the engine's best). With a direct `hit`, the order does not matter — log `gradeCorrect(...)` with flag `order` (a `check` card logs nothing), emit `{ kind: 'order', matters: false, replies }` and `{ kind: 'auto', uci: hit.reply }`, continue at `hit.index`. With a follow-up `hit` (DIRECTIVES 1.8) — emit `order` (matters: false), `auto` the reply, then `{ kind: 'prompt', key: followUp.key, mode: 'follow-up' }`, timed from that prompt, with no slip offer: the skipped move logs the card by `gradeCorrect(...)` with flag `order` (a `check` card logs nothing) and the item continues after step `hit.index`'s move; any other move logs Again with flag `order` (check cards too), `reveal`s the skipped move at the off-line position, `retry-later` for the card, sets `missedInItem`, and the item continues once the skipped move is played (not logged). Cards between the current step and `hit.index` log nothing. Without a hit, the order matters — emit `{ kind: 'order', matters: true, replies }`, then `ask-slip` as after any move that is not accepted (DIRECTIVES 1.8): declining is the soft fail (log Again, `reveal`, `retry-later`, `missedInItem`), a slip is the usual retry. `check`: accepted → no log; not accepted → same as `due` but only a miss is logged. An accepted move other than the step's line move (also after a reveal) emits `line` before the next `auto`. After a reveal, the accepted move must be played to continue (not logged). `retry` items log nothing.

- [ ] **Step 1: Failing tests**
```ts
expect(gradeCorrect({ seconds: 20, earlierMissInItem: false, afterSlip: false })).toBe('good');
expect(gradeCorrect({ seconds: 20.1, earlierMissInItem: false, afterSlip: false })).toBe('hard');
expect(isSound({ cp: 30, depth: 30 }, { cp: 25, depth: 30 }, 'black')).toBe(true);
expect(isSound({ cp: 25, depth: 30 }, { cp: 120, depth: 30 }, 'black')).toBe(false);
test('fast correct answers are Good and the check card logs nothing', ...);   // steps A(due) B(check) C(due)
test('after a miss, later cards in the item are Hard', ...);                  // miss A, show → A again, C fast → hard
test('a slip then a correct retry is Hard with the slip flag; later cards stay Good', ...);
test('a slip then a second miss is Again with the slip flag', ...);
test('a missed check card is logged as Again', ...);
test('an introduction logs only when the shown move is played', ...);
test('retry items log nothing', ...);
test('order does not matter: the most played reply reaches a later step', ...); // steps A(due) B C(due) D; at A play D's move; most played reply reaches D → A good, flag order, order effect matters:false, auto reply, prompt at D; C not logged
test('order matters: the most played reply leaves the line', ...); // a less played reply would come back → soft fail, order effect matters:true with both replies listed
test('an unsound other move gets no order check', ...);
test('orderResult lists replies by games with their shares and backInLine', ...);
```
- [ ] **Steps 2–4:** run → FAIL; implement; run → PASS.
- [ ] **Step 5: Commit** `feat(core): grading and the item runner (§5.1 with slips)`

### Task 9: Session builder

**Files:** Create `packages/core/src/session.ts`, `test/session.test.ts`.

**Interfaces — Consumes:** Tasks 4, 5, 7, 8. **Produces:**
```ts
export interface SessionSettings { newPerDay: number; sessionSize: number; retention: number; dayStartOffset: number } // dayStartOffset as in Task 7; `dayStart` below is the start of the local day holding `now`, derived from it (DIRECTIVES 1.7)
export function buildSession(rep: Repertoire, lessons: readonly Lesson[], states: ReadonlyMap<PositionKey, CardState>,
  log: readonly LogEntry[], s: SessionSettings, now: number, dayStart: number): Item[];
export function learningItems(rep: Repertoire, states: ReadonlyMap<PositionKey, CardState>, s: SessionSettings, now: number, exclude: ReadonlySet<PositionKey>): Item[];
export function newCardsLeft(log: readonly LogEntry[], s: SessionSettings, now: number): number; // newPerDay − cards introduced in the local day holding now, ≥ 0 (Home's "new cards left today")
// scheduler.ts:
export function localDayStart(now: number, dayStartOffset: number): number; // start of the local day holding now; RangeError unless 0 ≤ offset < 1 day
```
`buildSession` throws a `RangeError` unless `dayStart === localDayStart(now, s.dayStartOffset)`; `buildSession`, `learningItems` and `newCardsLeft` throw one unless `newPerDay` is a whole number ≥ 0 and `sessionSize` a whole number ≥ 1. Introductions are counted from the log: entries with grade `null` and flag `introduced`, each card once, with `dayStart ≤ ts < dayStart + 1 day`.

Due reviews: introduced cards with `isDue`; when more than `sessionSize` are due, the `sessionSize` with the highest reach (ties in repertoire order; DIRECTIVES 1.9); presented in repertoire order (side white first, then `path` uci sequence). Items: deepest uncovered due card first; its path is the item; due cards on it are `due` (covered), introduced cards between the first and last due card are `check`, everything before the first due card and everything else is `auto`. Items are then sorted in repertoire order. New: `newPerDay` − introductions since `dayStart`; lessons in order, skipping lessons whose path holds a card of that side not yet introduced (cards of lessons already chosen for this session count as introduced, so a line's lessons can follow each other in one session); a lesson whose cards are partly introduced (lessons are rebuilt when settings change) introduces only its new cards, and only those count toward the limit; lesson ids are never stored; whole lessons while they fit; a lesson larger than the whole daily limit is cut to its first `newPerDay` cards when nothing was introduced today. Each lesson gives a `lesson-intro` item (its cards `new`) and, after all intros, a `lesson-quiz` item (same steps, `due`).

- [ ] **Step 1: Failing tests**
```ts
test('due cards on one line make one item', ...);           // A(0) B(2) C(4) on one line, A and C due → one item: A due, B check, C due
test('a card is asked once per session', ...);              // second line through A: A is auto there
test('session size caps due positions', ...);              // 3 due, size 2 → two due steps in total
test('the daily new limit counts today\'s introductions', ...); // 7 introduced today, limit 10, lessons of 2 and 4 → only the 2-card lesson
test('a lesson waits for the cards on its line', ...);
test('order: reviews, intros, quizzes', ...);
test('learning cards that fall due come back as one-card items', ...);
```
- [ ] **Steps 2–4:** run → FAIL; implement; run → PASS; `pnpm --filter @opening-trainer/core test` all green.
- [ ] **Step 5: Commit** `feat(core): §5.3 session items, daily limit and lessons`

### Task 10 (V1): Live app with the bundle and ECO search

**Files:** Modify `apps/web/package.json` (deps: `@opening-trainer/core: workspace:*`, `@lichess-org/chessground@10.5.0`, `chessops@0.15.2`, `sql.js@1.17.0`; dev: `tailwindcss@4.3.5`, `@tailwindcss/vite`, `vitest`, `@types/sql.js`), `vite.config.ts` (`base: process.env.BASE_PATH ?? '/'`, Tailwind plugin), `src/main.tsx`, `src/App.tsx`. Create `src/routes.ts`, `src/data/bundle.ts`, `src/data/bundle.test.ts`, `src/ui/Board.tsx`, `src/ui/Home.tsx`, `src/ui/Openings.tsx`, `packages/core/src/eco/search.ts` (+ test), `.github/workflows/deploy-pages.yml`.

**Interfaces — Produces:**
```ts
// core
export function searchEco(lines: readonly EcoLine[], query: string, limit?: number): EcoLine[]; // case-, accent- and punctuation-insensitive on name (apostrophes dropped, hyphens and other punctuation as spaces); exact ECO code prefix, only when the query is typed as an uppercase code /^[A-E]\d{0,2}$/ (e.g. "B2"; "e4", "c4" and "e" search names); ranked: code match, then name starts-with, then contains; then fewer moves
// web
export function isGzip(bytes: Uint8Array): boolean;            // 1f 8b
export async function loadBundle(url: string): Promise<OpeningData>; // fetch → (gzip? DecompressionStream) → sql.js (wasm via ?url import) → openingDataFromRows
export function useHashRoute(): [route: string, go: (r: string) => void];
```
The bundle and ECO TSVs are imported with `?url` / `?raw` from the repository (`../../../data/bundles/2025-09-800-rapid.sqlite.gz?url`). `deploy-pages.yml`: on push to `main` and by hand; `pnpm install --frozen-lockfile`, `pnpm test`, `BASE_PATH=/openchess/ pnpm --filter @opening-trainer/web build`, upload `apps/web/dist`, deploy with `actions/deploy-pages` (current majors of each action).

- [ ] **Step 1: Failing tests:** `searchEco` (`'sicilian'` → first result `B20 Sicilian Defense`; `'B2'` → only codes starting B2; accents: `'grunfeld'` finds "Grünfeld"); `isGzip` on `[0x1f,0x8b,…]` and on `SQLite format 3\0`.
- [ ] **Steps 2–4:** run → FAIL; implement; run → PASS.
- [ ] **Step 5:** Home shows "Rapid, 800–999, Sep 2025 (from game data)" from the bundle meta; Openings shows the search and the selected line on a board. Check by `pnpm --filter @opening-trainer/web build && pnpm --filter @opening-trainer/web preview` in the Browser pane: search "Sicilian", the line plays on the board; no console errors.
- [ ] **Step 6: Commit** `feat(web): app shell, bundle loader, ECO search, Pages workflow`

Task 10 review (applied): `loadBundle` rejects a bundle whose meta `schema_version` is not 1 and a corrupt gzip with a plain message; load errors show the message with a "Try again" link; an `ErrorBoundary` wraps `<main>`; `build.chunkSizeWarningLimit` is 1000 kB (the ECO TSVs are about 400 kB of the main chunk), so the warning flags real growth; `deploy-pages.yml` runs `pnpm typecheck` before the build. A bundle rebuild pushed by `build-bundle.yml` (GITHUB_TOKEN) does not start the Pages workflow: run it by hand afterwards.

### Task 11 (V2): Repertoire from a pick

**Files:** Modify `apps/web/package.json` (`dexie@4.4.7`). Create `src/data/db.ts`, `src/data/repertoire-store.ts`, `src/data/settings.ts`, `src/ui/Repertoire.tsx`; modify `src/ui/Openings.tsx`.

**Interfaces — Produces:**
```ts
export const db: Dexie & { reviewLog: Table<LogEntry & { id?: number }, number>; picks: Table<Pick, number>;
  repertoire: Table<AcceptedEntry & { ts: number }, PositionKey>; explanations: Table<Explanation, string>; settings: Table<Settings & { id: 'settings' }, string> };
// stores: reviewLog '++id, ts, cardKey'; picks '++id'; repertoire 'key'; explanations 'title'; settings 'id'
export interface Settings { coverage: number; newPerDay: number; sessionSize: number; retention: number; depth: number; lessonLength: number; advantageStop: number }
export interface Explanation { title: string; url: string; historyUrl: string; excerpt: string; lastrevid: number; fetched: number } // filled in Task 14
export const defaultSettings: Settings; // 100, 10, 10, 0.9, 12, 6, 60; stored values outside their range fall back to that setting's default (withDefaults)
export async function appendLog(entry: LogEntry): Promise<number>; // db.ts: the only write path to reviewLog (append-only); Task 16's importAll is the only other writer
export async function addPick(p: Omit<Pick, 'id'>): Promise<number>;
export async function setAccepted(key: PositionKey, moves: string[], source: 'introduced' | 'edited', ts: number): Promise<void>;
export function useRepertoire(data: OpeningData, eco: EcoGraph): { data: OpeningData; rep: Repertoire; lessons: Lesson[]; picks: Pick[]; accepted: Map<PositionKey, AcceptedEntry>; settings: Settings } | undefined; // rebuilt when picks, repertoire or settings change (Dexie liveQuery); a read failure is thrown to the ErrorBoundary
```
Openings: side toggle; preview builds the repertoire with the candidate pick added and shows "{cards} cards in {lessons} lessons" (the candidate's cards = card keys in the preview that are not in the current repertoire, not counted by `pickId`) and any conflict of the candidate pick (`Conflict`: "You already play {san} here ({pick name})" with `kept.pickId`, or with the learned move when `kept` is `'accepted'`; `{san}` is the card's `reason.san`); "Add to my repertoire" → `addPick`, go to `#/repertoire?side={side}` (the query is split off before routes are compared). Repertoire: per side, cards in repertoire order with `nameLabel(card.name)`, accepted SAN, `aboutOneIn(reach)` and `reasonText(card.reason, data.meta, picks)`.

- [ ] **Step 1:** Build; in the Browser pane add "Sicilian Defense" as Black → the card count at the defaults: 46 cards in 24 lessons (rebuilt bundle with the Task 5C fixes, DIRECTIVES 1.6; checked by `repertoire-store.test.ts` and core's `lessons.test.ts`), each row with its reach ending "(from game data)" and its reason (data reasons end "(from game data)"; a pick's "From the line you picked: …" and "Your choice" do not); reload: the pick is still there.
- [ ] **Step 2: Commit** `feat(web): pick openings and see the repertoire`

Notes from the Task 10 review: Openings now gets only `eco`; pass it `data` too for the preview. The Board's `orientation` follows the side toggle.

### Task 12 (V3 + V4): Drill, reviews and the smoke test

**Files:** Create `src/ui/Drill.tsx`, `src/ui/Summary.tsx`, `src/clock.ts`, `apps/web/playwright.config.ts`, `apps/web/e2e/drill.spec.ts`; modify `src/ui/Home.tsx`, `package.json` (dev: `@playwright/test@1.65.2`; script `e2e`).

**Interfaces — Consumes:** `buildSession`, `learningItems`, `newCardsLeft`, `localDayStart`, `startItem`, `playMove`, `answerSlip`, `currentPrompt`, `orderResult`, `isSound`, `replay`, `appendEntry` (for each new log entry: states stay equal to a full replay even when an entry is out of order), `appendLog` (writes the entry to `reviewLog` after its states are computed with `appendEntry`), `setAccepted`. **Produces:** `now(): number` and `dayStartOffset(): number` in `clock.ts` (the only place the web app reads the time or the timezone). `dayStartOffset()` is `((4·60 + new Date().getTimezoneOffset()) mod 1440)` minutes (a non-negative mod, in ms), computed once per session in the app, never in core; the same value goes into every `SchedulerSettings` and `SessionSettings`, and `dayStart` is always core's `localDayStart(now, dayStartOffset)` from it, so the local day starts at 04:00 (DIRECTIVES 1.7) and `buildSession`'s check holds.

Drill: on a move that is not accepted, computes `orderResult` (soundness from the bundle evaluations here; Task 13 adds cloud and Stockfish) and passes it to `playMove`; an `order` effect shows one line per reply: "After {san} ({share}% at your level) you are back in your line" or "… the game leaves your line", plus the engine evaluation of both orders, all ending "(from game data)". Builds the session on entry; runs items through the runner; writes every `log` effect to `reviewLog` through `appendLog` (after computing the new states with `appendEntry`) and every introduction's accepted moves with `setAccepted(key, accepted, 'introduced')`; board input through chessground (legal moves from chessops); `reveal` shows the accepted move (soft-fail wording comes in Task 13: here "Your move here is X"); reason panel for `new` steps (`aboutOneIn`, `nameLabel(lesson.name)`, `reasonText(card.reason, data.meta, picks)`); progress "N left". When a lesson ends where its line stops, the drill says why ("Line ends: advantage …" with the `practicalEstimate` numbers: "about {expected}% at your level", and "{points} of {games} games" when there are games, or "No reply above your goal") and names the next lesson in order. At the end: `learningItems` for cards due now; then Summary (reviewed, learned, failed, and "Next card due in N min" from the states). Home: due count and new cards left today (`newCardsLeft(log, settings, now())`, with the day from `localDayStart`).

Notes for the caller of the runner (from the Task 8 review):
- Handle the effects of each call in sequence, in the order given.
- When a call returns no effects, the move was not taken: undo the board move.
- On a `line` effect, reset the board to its `key` before playing the next `auto`.
- A failed `retry` item is queued again at most once per session, so a session can't loop.
- "Line ends: …" after a lesson uses the lesson's real last card, `lesson.cards.at(-1)` and its `stop`, not the item's last step (a cut lesson's item ends earlier).
- `learningItems`: `exclude` is the keys still pending in the session (items and retries not yet run). Call it again after each round until nothing is due. Its items do not count toward session size.
- Soundness: `isSound(best, played, mover)` with the evaluation after the engine's best move (the position's own evaluation at `currentPrompt(state).key`) and the evaluation of `orderResult(...).after`; with either missing, the move is not sound (no order check).

The founder runs `pnpm --filter @opening-trainer/web exec playwright install chromium` once (a browser download; I won't run it).

- [ ] **Step 1: Write the smoke test** `e2e/drill.spec.ts` (`page.clock.install()`): open `#/openings` → search "Sicilian" → Black → Add → Home shows new cards → Start session → for each shown move, play it on the board (the test reads the target squares from `data-uci` on the prompt) → quiz: play the accepted moves → Summary shows learned cards → `page.clock.fastForward('00:10:00')` → Home shows due cards → Start → answer → Summary.
- [ ] **Step 2:** `pnpm --filter @opening-trainer/web e2e` → FAIL (screens missing).
- [ ] **Step 3:** Implement the screens.
- [ ] **Step 4:** `pnpm --filter @opening-trainer/web e2e` → PASS; `pnpm test` green.
- [ ] **Step 5:** Add `pnpm exec playwright install --with-deps chromium` and the e2e run to `deploy-pages.yml` before the build.
- [ ] **Step 6: Commit** `feat(web): drill sessions with lessons, reviews and the smoke test`

Notes from the Task 10 review: Playwright builds with base `/` first, and the Pages build (`BASE_PATH=/openchess/`) comes after it, since both write `apps/web/dist`. The vitest include is `src/**/*.test.ts`: widen it if a `.tsx` test is added. The `ErrorBoundary` around `<main>` already exists (`src/ui/ErrorBoundary.tsx`).

Task 12 review (applied): the drill's writes go through `DrillWriter` (`src/data/drill-writer.ts`), one after the other, an introduction's log entry before its `setAccepted`; the first failed write stops the session (status `error`, the board view-only, the queued writes skipped, "Could not save your answer: {message}. Reload to continue."). The prompt and feedback panel is an `aria-live="polite"` region and the board has an `aria-label`. Notes for later:
- An introduction never overwrites an accepted move whose source is `edited`: your own choice stays "Your choice" (Review Focus 5).
- Promotion on the drill board is always to a queen for now.
- Two tabs drilling at once can both introduce or grade the same cards; `replay` tolerates the extra entries. A `navigator.locks` guard can come later.

### Task 13 (V5): Evaluations and full feedback

**Files:** Modify `apps/web/package.json` (`stockfish@19.0.1`; `predev`/`prebuild`: `node scripts/copy-stockfish.mjs`), `.gitignore` (`apps/web/public/stockfish/`). Create `scripts/copy-stockfish.mjs`, `src/services/evals.ts`, `src/services/stockfish.ts`, `src/services/evals.test.ts`; modify `src/ui/Drill.tsx`.

**Interfaces — Produces:**
```ts
export function parseCloudEval(json: unknown, mover: Side): Evaluation | undefined;   // pvs[0].cp | pvs[0].mate, depth; already White's view
export function parseUciInfo(line: string, mover: Side): Evaluation | undefined;     // "info depth 16 … score cp 31 …" → White's view (negate for Black)
export async function evaluate(data: OpeningData, key: PositionKey): Promise<Evaluation | undefined>; // bundle → cloud (FEN = key + " 0 1", 60 s pause after 429) → Stockfish `go depth 16`; memory cache
```
`copy-stockfish.mjs` copies `stockfish-19-lite-single.js` and `.wasm` into `public/stockfish/`. Drill: `ask-slip` shows "Slip — try again" and "Show my move"; on `reveal`, evaluate the card position and the position after the played move: `isSound` → "OK — but your move here is X", otherwise or when either evaluation is missing → "Your move here is X".

- [x] **Step 1: Failing tests:** `parseCloudEval({ depth: 40, pvs: [{ cp: 31 }] }, 'black')` → `{ cp: 31, depth: 40 }`; `parseUciInfo('info depth 16 seldepth 20 score cp 31 nodes 1', 'black')` → `{ cp: -31, depth: 16 }`; `parseUciInfo('… score mate -3 …', 'white')` → `{ mate: -3, … }`; 404 body → undefined. Review Focus 4: `evaluate` with fetch rejecting and no worker → `undefined`, and the Drill shows the neutral text (extend the smoke test: play a non-accepted move, choose "Show my move", expect "Your move here is").
- [x] **Steps 2–4:** run → FAIL; implement; run → PASS (unit and e2e).
- [x] **Step 5:** In the Browser pane: answer a card with a sound move that is not yours → "OK — but your move here is X"; use "Slip — try again" and answer right → the log entry is Hard with `slip`. (Done in Chromium through a throwaway Playwright script, not the Browser pane: 2…Nf6 at the 2.Bc4 card gave "OK — but your move here is Nc6"; a miss outside the bundle showed "Checking…", Stockfish answered in about 0.3 s, and the slip retry was logged `hard` with `slip`.)
- [x] **Step 6: Commit** `feat(web): soft fails from bundle, cloud and Stockfish evaluations`

Task 13 notes:
- Files: `scripts/copy-stockfish.mjs` copies `bin/stockfish-19-lite-single.js`, `.wasm` and `Copying.txt` (the GPL text, for the About page's licence and source link in Task 16, DIRECTIVES §11) into `public/stockfish/` (ignored by git). It runs as `predev` and `prebuild`, and in Playwright's `webServer` command, which calls `vite build` directly. The worker is `new Worker(BASE_URL + 'stockfish/stockfish-19-lite-single.js')`; the engine finds the `.wasm` beside it, so it works under `/openchess/`. Task 16's PWA must precache or runtime-cache `stockfish/*` (about 1.9 MB) for offline use.
- `src/services/stockfish.ts`: `createEngine(makeWorker, timeoutMs)`, one search at a time; a search (including the engine's start on first use) that has not ended within `SEARCH_TIMEOUT_MS` = 15 s gives nothing and the worker is terminated; a worker error does the same; the next search makes a new worker. `src/services/evals.ts`: `createEvaluator({ now, fetch, engine })` returns an `Evaluator` `{ evaluate(data, key), cached(key) }` whose results are `SourcedEvaluation` `{ evaluation, source: 'bundle' | 'position' | 'cloud' | 'stockfish' }` (core's `Evaluation` is unchanged); `evaluator()` is the app's (clock from `clock.ts`). Chain: bundle → `terminalEvaluation` (source `position`: a finished game, by the rules; Stockfish and the cloud have no score for it) → cloud (one request at a time, 5 s timeout by `setTimeout` + `AbortController`, nothing for 60 s after a 429) → Stockfish `go depth 16`. Results from the cloud and Stockfish are kept in memory (`cached` reads them at once); a position that got nothing is asked again next time.
- Drill: a miss at a `due`/`check` prompt, or another move at a `follow-up` prompt, is judged before `playMove`. The keys: the card, the position after your move and, at `due`/`check`, the position after the line's move (for the facts). When all are known (bundle, finished game, or `DrillInput.cached`) it is judged at once, with no "Checking…"; otherwise the session waits (`view.checking`, "Checking…", no prompt, the board view-only) and exposes `evaluationRequest { id, keys }`. `src/evaluation-checks.ts` (`EvaluationChecks`) evaluates the keys once per id and calls `evaluated(id, results, now)` when all have answered or after `CHECK_TIMEOUT_MS` = 10 s (in `stockfish.ts`) with what has arrived; a missing one makes the move not sound. A result for another id, after `stop()`, or after the screen unmounted is dropped; a throw while handing a result back goes to the same stop and message as a failed save ("Could not save your answer: …"). The move is graded and logged at the time it was made; the prompt after it is timed from when it is shown (core `promptShown(state, now)`). The soundness of each judged move is kept by key and move, so the answer after "Show my move" uses it: "OK — but your move here is X" when sound, else "Your move here is X" (`revealText`), at a follow-up prompt too (DIRECTIVES 1.11).
- Move-order facts (DIRECTIVES 1.11): only the replies the repertoire would follow (core `coveredReplies(data, key, reach, settings)`: Σ games ≥ `minGames` and `reach × games / Σ games ≥ 1 / coverage`, with the card's reach, as `buildRepertoire` does for one position), most played first; then "{n} rarer replies (from game data)" ("1 rarer reply" for one). The "Engine: …" line names each number's source: "(from game data)", "(Lichess cloud)", "(Stockfish)", and "(checkmate)" or "(stalemate)" for a finished game not in the bundle; a position with no evaluation is left out.
- Later calibration: `isSound` can compare a bundle `best` with a cloud or Stockfish `after` (mixed sources and depths).
- Direct order hits (the reply alone reaches a later step) cannot occur in items built by `buildRepertoire` (equal positions at different plies need a cycle, and cycles are removed), so the "logged at move time after a wait" test covers a follow-up miss and a second miss after a slip; core's runner tests cover the direct hit's timing.
- When game import arrives (Phase 3), every Lichess call (cloud evaluations, game import) shares one queue and one 429 pause (DIRECTIVES §11); today the queue and pause live inside `createEvaluator`.
- e2e: `context.route` aborts every `lichess.org` request and every `/stockfish/` request, so the chain ends with no evaluation and the test does not wait on the engine. In the review session the test plays, at the first card, a legal move into a position the bundle does not have (read from the committed bundle with sql.js), and expects the slip offer, then exactly "Your move here is X" and one failed card.
- `stockfish@19.0.1` is a 161 MB npm download (it holds every flavour); only the lite single-threaded files (1.9 MB) are copied.

### Task 14 (V6): Wikibooks excerpts

**Files:** Create `packages/core/scripts/wikibooks-index.ts` (dev: `tsx`), `data/wikibooks/index.json`, `packages/core/test/wikibooks-index.test.ts`, `apps/web/src/services/wikibooks.ts`, `src/services/wikibooks.test.ts`, `src/ui/WikibooksPanel.tsx`; modify `Drill.tsx`, `README.md` (credits).

**Interfaces — Produces:**
```ts
// data/wikibooks/index.json: { source: "https://en.wikibooks.org/wiki/Chess_Opening_Theory", built: "YYYY-MM-DD", pages: { title: string; key: string; length: number }[] } sorted by key, then title
export function excerptFrom(extract: string, maxChars?: number): string;   // text after the first "== … ==" heading up to the next heading, trimmed, cut at a sentence end ≤ 1500 chars
export function pageFor(index: WikibooksIndex, path: PositionKey[]): { page: IndexPage; exact: boolean } | undefined; // last non-stub page on the path (exact when it is the last key)
export async function explanationFor(index: WikibooksIndex, path: PositionKey[]): Promise<Explanation | undefined>; // `Explanation` from db.ts (Task 11); cached in db.explanations by title; 1 request at a time
```
Script: list titles with `generator=allpages&gapprefix=Chess_Opening_Theory/&gapfilterredir=nonredirects&prop=info` (follow `continue`), replay each title's moves with `keyAfterMoves` after stripping `+`/`#`, skip titles that don't replay. Run: `pnpm --filter @opening-trainer/core exec tsx scripts/wikibooks-index.ts > ../../data/wikibooks/index.json`.

- [x] **Step 1: Failing tests:** core: the committed index has 2,670 pages and 2,667 distinct keys (F5), every key equals `keyAfterMoves` of its title's moves, and every key is in normal form. Web: `excerptFrom` on the 1…c5 text sample (write a short neutral fixture: headings and placeholder sentences, no chess claims) and `pageFor` (stub skipped, nearest ancestor chosen, `exact` flag).
- [x] **Steps 2–4:** run the script, then the tests → PASS.
- [x] **Step 5:** Panel: excerpt + credit line (title, page link, history link `…&action=history`, "CC BY-SA 4.0"); not exact or no page → "No explanation for this position. Nearest: {title}" plus `gameDataLine` (from game data). Check 1…c5 in the Browser pane. (Done in Chromium through a throwaway Playwright script against `vite preview` under `/openchess/`: as White with the Sicilian Defense pick, the introduction at 1.e4 c5 (Play 2.Nf3) showed the live "Chess Opening Theory/1. e4/1...c5" excerpt, 627 characters, with its title, history and licence links, each opening in a new tab; the excerpt was kept in `explanations`. The start position showed "No explanation for this position." and "Next move at your level: 1.e4 in 70% of games (from game data)"; a page whose request failed showed "Could not load the Wikibooks page …" and the game-data line.)
- [x] **Step 6: Commit** `feat: Wikibooks excerpts with credit (index of 2,670 pages)`

Task 14 notes:
- Index (2026-12-06 run): 7 API requests, 2,680 non-redirect pages, 2,670 replay into 2,667 distinct positions, the same as F4 and F5 (DIRECTIVES 1.12 §6 now gives these counts). The 10 that do not replay are the index pages (ECO volumes A–E, Great Big Opening Survey, How to navigate this wikibook, Local manual of style, Pachinko Index, Super theory table). 139 pages are stubs (< 300 bytes). Of the 3 positions with two titles, 2 have two non-stub pages (an Italian Game transposition; 1.d4 Nf6 2.Nc3 d5 3.Bh6 and 1.d4 d5 2.Nc3 Nf6 3.Bh6): `pageFor` shows the longer page. No title has a move number that disagrees with its ply.
- Refresh: `pnpm --filter @opening-trainer/core wikibooks-index` (script `packages/core/scripts/wikibooks-index.ts`, run by `tsx`; it writes `data/wikibooks/index.json` through a temporary file, so a failed run keeps the old index; without an argument it prints to stdout). The plan's `exec tsx … > ../../data/…` form only works when the shell is in `packages/core`. The title parser (`titleMoves`, `titleKey`, `comparePages`) is in `scripts/wikibooks-titles.ts`, shared with the core test; `packages/core/tsconfig.json` now includes `scripts`. The index is one page per line, so a rebuild reads as a diff.
- Web: `src/services/wikibooks.ts` has `pageText`, `shorten`, `excerptFrom`, `pageFor`, `explainPosition`, `missExplanations`, `parseIndex`, `wikibooksIndex()` (the index is a separate asset, `?url` import, about 490 kB, 48 kB gzip, fetched once by the drill screen), `ExplanationLoader` (only the latest load reaches the panel; a replaced or dropped load leaves the queue) and `createWikibooks({ fetch, store, now })` with `explanation(title, signal?)` and `explanationFor(index, path, signal?)`. A stored record is used when its `parser` is `PARSER_VERSION` (2), its excerpt is not empty and it is at most 30 days old (`MAX_AGE_MS`, by the injected clock); otherwise the page is fetched again (one request at a time, 10 s timeout) and stored, and when that request fails the stored text (same version) is returned, else `undefined`. A failed store read counts as nothing stored; a failed store write still returns the fetched excerpt. A page with no text to quote is never stored (kept in memory for the session). Aborting `signal` before a request starts drops it from the queue unless another caller still wants the page; a request in flight is not aborted. `Explanation.parser` is an optional field (no Dexie upgrade).
- Excerpts (DIRECTIVES 1.12): the lead, else the first section with text (any level), skipping Theory table, Statistics, References, See also, External links, Further reading; cut at the last sentence end within 300 characters (150 for the move you played), at a word with "…" only when the first sentence is longer. "...", "!?", "?!", "!!", "??", "e.g.", "i.e." and a period after a digit ("3." or "3... Nf6") do not end a sentence. Then "Read more on Wikibooks" and "Shortened from Wikibooks: {title} · history · CC BY-SA 4.0". An empty page: "The Wikibooks page {title} has no text to show here."; a failed request: "Could not load the Wikibooks page {title}."; no index: "Explanations could not be loaded."; each with the game-data line.
- Drill (DIRECTIVES 1.10, 1.12): `DrillView.explain = { path }` only in lessons: at an introduction, the position after the move shown (Black learning 1…c5 sees the "1. e4/1...c5" page), and where a lesson's line ends, the board's position. Nothing at a `due`, `check` or `follow-up` prompt, answered or not, nor at a reveal. Each reveal in a review item (a lesson quiz is a review) records a `MissView` (your move, the move you played, with paths); when the item ends with misses the status is `misses` ("Continue" before the next item, or the line's end), and a stopped session (`error`) shows the item's misses too. A slip retry answered right is no miss. `MissesPanel` shows, per miss, "Your move {n}.{san}" with your move's page (300 characters), then "You played {n}.{san}" with its page or nearest page (150), left out when it is the same page as yours. The panels sit outside the `aria-live` region.
- e2e: `context.route` answers every `wikibooks.org` request with a neutral extract (placeholder sentences) and CORS headers; the test checks the Sicilian page's credit title, the shortened credit and "Read more" at the first introduction of the Black lesson (Play 1…c5); no panel and no game-data line at the review prompt, the slip offer and the reveal; and the miss's panel before "Continue" once the item has ended.
- Task 14 review (applied, DIRECTIVES 1.12, shaping Q18): checked in Chromium through a throwaway Playwright script against `vite preview` under `/openchess/`, with one real Wikibooks request: the Black Sicilian lesson's first introduction (Play 1…c5) showed the "Chess Opening Theory/1. e4/1...c5" page, shortened to 277 characters at a sentence end, with "Read more on Wikibooks" and the shortened credit; the request carried the new `Api-User-Agent`. The index was not rebuilt (its script's User-Agent changed only).
- For Task 16: precache `data/wikibooks/index.json` (the hashed `assets/index-*.json`) with `json` in Workbox `globPatterns`; excerpts already work offline once fetched (IndexedDB, up to 30 days before a refetch, kept if that fails). Wikibooks requests need no service-worker cache. Decide whether backups include `explanations`: it is a cache, and the reviewer suggests not. The About page's Wikibooks credit can reuse the README's wording (CC BY-SA 4.0, link to the book, shortened live excerpts with title, page, history and licence).

### Task 15 (V7): Build your lines

**Files:** Create `packages/core/src/builder.ts`, `packages/core/test/builder.test.ts`, `apps/web/src/ui/LineBuilder.tsx`; modify `src/index.ts`, `src/routes.ts` (`#/build`), `src/ui/Repertoire.tsx`, `src/ui/Home.tsx` (nav link "Build"); add a smoke-test step.

**Interfaces — Produces:**
```ts
export interface ViewMove { uci: string; san: string; to: PositionKey; games: number; share: number; white: number; draws: number; black: number;
  evaluation?: Evaluation; win?: number;   // your win % after the move, when evaluated
  mine: boolean;                            // your turn: among the card's accepted moves
  inTree: boolean; reach?: number }         // opponent's turn: the target is in sides[side].reach, with its reach
export interface PositionView { key: PositionKey; side: Side; turn: 'yours' | 'theirs'; moves: ViewMove[]; card?: Card;
  win?: number;                             // your win % here, when evaluated
  stop?: 'advantage' | 'depth' | 'goal' }   // why no move continues from here: the stop of the card whose move led here, else 'goal' when no reply is in the tree
export function positionView(data: OpeningData, rep: Repertoire, side: Side, key: PositionKey): PositionView; // moves: games desc, then uci
```
Line builder (`#/build`, opened from the nav at the start for a chosen side, or from a repertoire card row at that card's `path`): board; the line so far as SAN with "Back"; at your turn the moves with share, results (W/D/B %), `formatEval` and win % (from game data), your move marked; "Make this my move" → `setAccepted(key, [uci], 'edited')`, "Also accept", "Remove" (not the last one); choosing a move plays it. At the opponent's turn the replies with share and `aboutOneIn(reach)`; below-goal replies greyed and not clickable. `stop` shows "Advantage: about {expected}% at your level; you scored {points} of {games} games here (from game data)" (from `practicalEstimate`; the games part only when there are games), "Line ends: repertoire depth, {n} of your moves" (the drill's wording, Task 12 review) or "No reply above your goal". Align the advantage and goal wording with the drill's "Line ends: …" lines too, ideally through one shared helper. At a stop, "Next open branch" jumps to the nearest position on the current line with an opponent reply in the tree whose line you have not walked yet (or says the side is complete). The view rebuilds from `useRepertoire` after each change. A card whose accepted move is not in the bundle has no bundle evaluation or games, so only the depth stop or a checkmate can stop it (a stalemate scores 52–53% through the fitted curve, below the lowest setting of 55%); otherwise no reply is followed after it, and `positionView` shows 'goal' there. Review Focus 5: extend the smoke test — after learning, change the first card's move in the builder, then drill: the card keeps its key (same review history) and accepts only the new move.

- [x] **Step 1: Failing tests** (core, fixtures): moves ordered and `mine` set at your turn; `inTree` and `reach` at the opponent's turn follow the coverage goal; `stop` is `'advantage'`, `'depth'` or `'goal'` in the three cases; `win` is from your side (Black sees 25% where White sees 75%).
- [x] **Steps 2–4:** run → FAIL; implement; run → PASS; extend `e2e/drill.spec.ts` → FAIL; implement the screen → PASS.
- [x] **Step 5:** Browser pane: as White, walk 1.e4 c5, choose 2.c3 instead of 2.Nf3, follow replies to a stop marker; the repertoire below changes and learned cards elsewhere stay. (Done in Chromium through a throwaway Playwright script against `vite preview` on port 4191: with King's Pawn Game as White and one session learned (9 cards, all on 1…e5), 1.e4 c5 2.c3 made "Your choice" and followed 2…Nc6 3.d4 to "Line ends: no reply above your goal (from game data)"; "Next open branch" went to 1.e4 e5; the repertoire kept 65 cards (1.e4 c5 2.Nf3 Nc6 3.Bc4 out, 1.e4 c5 2.c3 Nc6 3.d4 in), all 9 learned cards stayed and the 18 log entries were untouched. Walking the White and Black trees by "Next open branch" reached advantage stops such as "Line ends: advantage, about 64% at your level, 248.5 of 385 games (from game data)"; Black's 1…c5 reads "engine +0.3, 47% for you".)
- [x] **Step 6: Commit** `feat: step-by-step line builder`

Note from the Task 10 review: `useHashRoute` returns the whole hash path, so a route like `#/build?…` needs its query split off before routes are compared.

Task 15 notes:
- Core `builder.ts`: `positionView(data, rep, side, key)` as specified; at your turn, accepted moves the bundle does not have are listed last with no games; `inTree`/`reach` are set at both turns (the position after the move is in `sides[side].reach`). `stop` is set only at the opponent's turn in your tree: the stop of a card whose move enters the position (its parent moves), else `'goal'` when no reply is `inTree` (Task 15 review: the plan's rule). A reply whose position is reached by another order counts, so the line goes on there; on the committed bundle with four picks at 1 in 50/100/200 this differs from the drill's earlier "no reply followed" rule on 3 of 409 cards (Sicilian transpositions at 1 in 200), whose lesson ends now show no "Line ends" line. An accepted move the bundle does not have leads to `'goal'` (no replies), or `'depth'` at the depth. `droppedCards(before, after)` gives the cards of one repertoire the other no longer has. `lineEnd(data, rep, side, key, settings)` gives a `LineEnd` (checkmate; advantage with `practicalEstimate` judged at the ply after the first entering card and the position's reach; depth; goal); `nextOpenBranch(data, rep, side, line, walked)` gives the moves into the nearest unwalked in-tree reply on the line (deepest first, most reached first), else the path to the most reached unwalked card (repertoire order on ties), else `undefined`.
- Shared wording: core `reasons.ts` `lineEndText(end)` writes every "Line ends: …" line; the drill's `stopText` now calls `lineEnd` + `lineEndText` and shows what it showed before, apart from the 3 transpositions above (its tests unchanged). The builder uses the same lines, so its advantage line reads "Line ends: advantage, about 64% at your level, 248.5 of 385 games (from game data)" and its goal line "Line ends: no reply above your goal (from game data)", not the wording first written above ("Advantage: … you scored …", "No reply above your goal").
- Web: `#/build?side=…&line=e2e4,c7c5` (`buildRoute`, `lineFromQuery` in `routes.ts`; the query is split off before routes compare). The line lives in the route, so "Back", the move buttons and the browser's back agree. The "Build" link is in the nav in `App.tsx` (the nav is there, not in `Home.tsx`); each repertoire card row has "Build from here" (its `path`). The board is view-only: moves are chosen from the list. At your turn: "Make this my move" (`[uci]`; for a move already accepted, it moves to the front and the others stay), "Also accept", "Remove" (never on the last accepted move); their accessible names name the move ("Make 2.c3 my move", "Also accept 2.c3", "Remove 2.c3"); the edit actions appear only where you have a card. All three go through `editAccepted(key, change, fallback, ts)` (`repertoire-store.ts`), which reads the stored entry and applies the change (`editedMoves`: make first, append, remove, never empty) in one readwrite transaction, so quick edits never lose each other; `setAccepted` also refuses an empty list. A move that is not yours can be played to look at the replies: most are greyed (not in your tree), but a reply that transposes into your tree is `inTree` and can be followed. A move that ends the game reads "…(from game data); ends the game, 100% for you (checkmate)" (or "(stalemate)"), never "#1": core `endedLabel` is the drill's label for a finished position too. "Next open branch" remembers the positions walked in this visit, per side (lost on reload); with nothing open it says "Every line of yours as {side} has been walked." Row text: `builder-text.ts`.
- An introduction never replaces an `edited` move: besides the drill's check on its input, `setAccepted(…, 'introduced')` now checks the stored entry in one Dexie transaction, so a session that started before an edit (another tab, or writes still queued) cannot overwrite it.
- Cards that leave the repertoire after an edit (e.g. 2.Nf3 → 2.c3 drops the cards after 2.Nf3) are simply not built any more: they are not listed, not due and not counted; their log entries and accepted entries stay in IndexedDB, and they come back with their history if the line comes back. A card reached by another move order stays (the e2e shows one).
- Asking first (DIRECTIVES 1.14, shaping Q19): before an edit, `learnedDropped` builds the repertoire with the edit (one `buildRepertoire`) and counts the dropped cards that have a state in `replay(log)`. With any, `EditFlow` (`src/ui/edit-flow.ts`) holds the change and shows "This removes {n} learned cards from your repertoire. Their history is kept if you switch back." ("card" for 1) with "Change it" and "Cancel"; otherwise the edit is saved at once. The question closes when you move to another position.
- e2e: at the first Black card, "Make 1…e5 my move" asks; Cancel keeps 1…c5, "Change it" changes it, and "Make 1…c5 my move" goes back at once (only unlearned cards drop). Then (Review Focus 5) after the review session, "Build from here" on the card missed there, "Make this my move" on another move, follow it; ten minutes later that card comes back as a `due` prompt with the same key, the old move gets the slip offer, and the new move is accepted.

### Task 16 (V8): Settings, backup, offline, About → Milestone 0

**Files:** Modify `apps/web/package.json` (`vite-plugin-pwa@2.0.0`), `vite.config.ts`. Create `src/ui/Settings.tsx`, `src/ui/Backup.tsx`, `src/ui/About.tsx`, `src/data/backup.ts`, `src/data/backup.test.ts`; modify `README.md`, `CLAUDE.md`.

**Interfaces — Produces:**
```ts
export interface Backup { format: 'opening-trainer-backup'; v: 1; exportedAt: number; reviewLog: LogEntry[]; picks: Pick[]; repertoire: (AcceptedEntry & { ts: number })[]; settings: Settings }
export function parseBackup(text: string): Result<Backup, string>; // rejects other formats, other v, bad JSON, entries without the log fields
export async function exportAll(): Promise<Blob>;
export async function importAll(b: Backup): Promise<void>;          // one Dexie transaction: clear and fill reviewLog, picks, repertoire, settings
```
`dayStartOffset` is not a user setting: wherever `SchedulerSettings` or `SessionSettings` is built from `Settings`, it comes from `((4·60 + new Date().getTimezoneOffset()) mod 1440)` minutes, computed in the app (`clock.ts`), never in core (DIRECTIVES 1.7). PWA: `generateSW`, precache the app, the bundle, the index and sql.js wasm (`maximumFileSizeToCacheInBytes: 6_000_000`); runtime `CacheFirst` for `/stockfish/`. Workbox `globPatterns` must include `gz` and `wasm` (the bundle and sql.js), not only the defaults (Task 10 review). Settings: coverage N (10–10 000, Task 16 review), new a day (0–50), session size (1–50), retention (0.80–0.97), repertoire depth (1–15), lesson length (1–12), advantage stop (55–90%). About: licences and links — AGPL-3.0 (this app), Stockfish 19 GPL-3.0 with source links (official-stockfish/Stockfish, nmrugg/stockfish.js), chessground and chessops GPL-3.0, ts-fsrs MIT, sql.js MIT, Dexie Apache-2.0, Lichess datasets CC0, ECO names CC0, Wikibooks CC BY-SA 4.0.

Notes from Task 13 for this task:
- Workbox `globPatterns` must add `stockfish/*` with `.wasm` and `.txt` (the wasm, 1.85 MB, is under the 2 MiB default `maximumFileSizeToCacheInBytes`).
- Once a service worker exists, set Playwright `use.serviceWorkers: 'block'`, so the smoke test's `context.route` still sees every request and keeps the no-evaluation path.
- About: link nmrugg/stockfish.js v19.0.1 and official-stockfish/Stockfish, with the network credit from the engine file's header, and `stockfish/Copying.txt` (DIRECTIVES §11).

- [x] **Step 1: Failing tests:** `parseBackup` round-trips an export; rejects `{"format":"other"}`, `v: 2`, `"not json"`, a log entry without `cardKey` — and (Review Focus 3) a failed import leaves the tables as they were (unit test with `fake-indexeddb`).
- [x] **Steps 2–4:** run → FAIL; implement; run → PASS.
- [x] **Step 5:** Extend the smoke test: export → clear storage → import → Home shows the same due count; offline (`context.setOffline(true)` after load) → a session still runs.
- [x] **Step 6:** Final checks, output shown: `pnpm test`, `pnpm typecheck`, `pnpm build`, `pnpm --filter @opening-trainer/web e2e`, `cd tools/pipeline && .venv/bin/pytest`.
- [x] **Step 7:** README status → "Phase 2 — Drill (Milestone 0)"; CLAUDE.md stack/commands updated.
- [x] **Step 8: Commit** `feat(web): settings, backup, offline use and licences (Milestone 0)`

Task 16 notes:
- Backup (`src/data/backup.ts`): `{ format: 'opening-trainer-backup', v: 1, exportedAt, reviewLog, picks, repertoire, settings }`; `explanations` is left out (a cache that refills itself; excerpts are kept on import). `readBackup(exportedAt)` reads the four stores in one read transaction (the log without its ids, settings through `withDefaults`); `exportAll(exportedAt = now())` gives the JSON `Blob`; `backupFileName` is `opening-trainer-backup-YYYY-MM-DD.json` with the calendar date from `clock.ts` (`localDate`, not the 04:00 study day). `importAll` clears and fills `reviewLog`, `picks`, `repertoire` and `settings` in one `rw` transaction (log entries in file order with new ids; picks keep their ids, since the earlier pick wins a conflict); a failed write rolls every table back (tested with `fake-indexeddb`: a rejected `settings.put` and two picks with one id). `appendLog` and `importAll` remain the only writers of `reviewLog`.
- `parseBackup` refuses, with the reason in words ("the file is not JSON", "the file is not an Opening Trainer backup", "the backup is version 2; this app reads version 1", "review log entry 2: cardKey is missing or not a position", …): bad JSON, another `format`, a `v` other than 1, a missing `exportedAt` or list, a log entry whose fields are missing or of the wrong type (`v` 1, `ts` a number, `cardKey` a position key in normal form, `move` UCI, `grade` again/hard/good/null, `assisted` boolean, `flags` strings, `source` drill), a pick (positive whole id, used once; side; eco, name text; sans strings), an accepted entry (normal-form key, listed once; non-empty UCI moves; source introduced/edited; ts) and settings. Settings are checked through `settings.ts` (`validSetting`, `settingProblems`, the same checks as `withDefaults`) and a file with a setting missing or out of range is **refused, not clamped**: the app never writes one, so such a file is not its own. Unknown fields are dropped.
- Settings (`#/settings`, `src/ui/Settings.tsx`): the seven settings with their ranges (`SETTING_RANGES`, `rangeText`) and defaults; a value out of range shows "Out of range: enter …" and disables Save; "Back to the defaults" fills the form (saved on Save); `saveSettings` refuses anything out of range. The advantage stop offers 55–90 (no "off", DIRECTIVES 1.15). A note says that the coverage goal, depth and advantage stop rebuild the repertoire and that cards that leave it keep their history. Saving now asks before dropping learned cards (Task 16 review, DIRECTIVES 1.15). `dayStartOffset` stays out of the settings (only `clock.ts`).
- Backup (`#/backup`): "Export my data" downloads the file; import reads a chosen file, shows what it holds (export date, log entries, picks by name and side, positions with your moves, settings) and asks "Replace your data with this backup? …" with "Replace my data" and "Cancel"; a refused file reads "{file} cannot be imported: {reason}. Your data is unchanged." About (`#/about`): AGPL-3.0 and the source link; Stockfish 19 (GPL-3.0) with Stockfish.js 19.0.1, the npm package, the official source at `sf_19`, the authors and the network credit from the engine file's header, and `stockfish/Copying.txt`; the libraries with licences (chessground and chessops are GPL-3.0-or-later; React, Workbox and Tailwind added); Lichess datasets and cloud API, ECO names, Wikibooks. Settings, Backup and About render without the bundle (they show even when it fails to load). Nav links for all three.
- Offline (`vite.config.ts`, vite-plugin-pwa 2.0.0, `generateSW`): precaches every `**/*.{html,js,css,gz,wasm,json,txt}` with `maximumFileSizeToCacheInBytes: 6_000_000`: 10 entries, about 7.0 MB (the app, the bundle, the Wikibooks index, sql.js wasm and `stockfish/*`). Stockfish is precached rather than runtime-cached as first written above (Task 13 notes allowed either), so the engine works offline even if it never ran online. `navigateFallback: 'index.html'`. (Updates: see the Task 16 review below; the first version set `skipWaiting`.) No web app manifest (`manifest: false`): no install to the home screen before Milestone 0 (DIRECTIVES 1.15). Lichess and Wikibooks requests are not handled by the service worker.
- Playwright: project `chromium` (`drill.spec.ts`, base `/`, `serviceWorkers: 'block'`) and project `offline-sw` (`offline.spec.ts`, `serviceWorkers: 'allow'`), served from a second build with base `/openchess/` into `dist-e2e-pages/` on port 4181 (ignored by git); `vite build` takes well under a second, so the second build is cheap. Helpers `playMove` and `runSession` moved to `e2e/helpers.ts`. The drill test now ends with: a month later, export (file name with the page's date, no `explanations`), a file from another app refused with the data unchanged, the import into a new browser context (empty storage) on the same clock time, its question showing the date and counts, Home showing the same due and new counts, then offline (`setOffline(true)` after load) a whole session from what is loaded. (Emptying the stores in place needs a reload, and a reload stopped the timers of Playwright's installed clock, so the new context stands in for clearing storage.) `offline-sw` loads the app once, waits for the service worker, goes offline and reloads: the page, the bundle and sql.js come from the service worker, a Stockfish worker answers `uciok`, `stockfish/Copying.txt` loads, and a Sicilian lesson session runs to its summary.
- Manual check (throwaway Playwright script, deleted, against `vite preview` of the `/openchess/` build on port 4192, service workers allowed): the service worker's scope was `/openchess/` with the 10 entries; offline reload served the page, CSS, JS, bundle and sql.js wasm from it (status 200, `fromServiceWorker`), the data line showed; a Sicilian lesson ran offline, and at a review a move outside the bundle (2…g5) was checked by Stockfish loaded from the cache (`stockfish-19-lite-single.js` and `.wasm`, both from the service worker) and answered "Your move here is Nc6" after about 0.8 s; export gave `opening-trainer-backup-2026-12-06.json` (16 log entries, 1 pick, 8 positions, no explanations); its import showed the question and Home showed the same counts after.
- `pnpm-workspace.yaml` now has `allowBuilds: { esbuild: false }`: pnpm 12 ended `pnpm install --frozen-lockfile` with exit 1 ("Ignored build scripts: esbuild", since `tsx` arrived in Task 14), which would stop the Pages workflow's install; denying the script keeps what happened before (it never ran) and the install exits 0.
- Later: icons and a web app manifest (install to the home screen, after Milestone 0, DIRECTIVES 1.15); the SAN text input stays after Milestone 0.

Task 16 review (applied, DIRECTIVES 1.15, shaping Q20):
- Updates: `registerType: 'prompt'`, `injectRegister: false`, `clientsClaim` kept and `skipWaiting` dropped (so only a page with no worker yet is taken over: the first visit is controlled at once, and a new version waits). `src/ui/UpdatePrompt.tsx` registers the worker through `useRegisterSW` (`virtual:pwa-register/react`; `workbox-window@7.4.1` is now a dependency, which the virtual module imports) and shows `UpdateBar` "New version — Reload" while `needRefresh`; Reload calls `updateServiceWorker(true)` (skip waiting, then the page reloads under the new version). Workbox fires `waiting` again at each registration while a worker waits, so the bar shows on every load until you choose Reload. `src/update.ts` `checkForUpdates` calls `registration.update()` every hour (`UPDATE_CHECK_MS`), a failed check ignored. Tests: `UpdatePrompt.test.tsx` (the bar, with the hook mocked; rendered with `react-dom/server`, so no DOM library; vitest now includes `*.test.tsx`), `update.test.ts`, and the `offline-sw` test "a new version waits until Reload": it appends a message handler to `dist-e2e-pages/sw.js` (the new version answers "new"), reloads (the bar appears, a worker waits, the page still runs the old one), reloads again (the bar is back, nothing switched), then Reload switches to the new version and the bar is gone; the file is restored after.
- Settings ask first: `settingsDropped(data, eco, view, states, next)` and `changesCards` (`repertoire-store.ts`) build the repertoire with the new coverage, depth and advantage stop and count the learned cards that leave it (`droppedCards`, as `learnedDropped`). `EditFlow` is generic now (`EditFlow<C>`) and the Settings screen uses `EditFlow<Settings>`: the builder's question ("This removes {n} learned cards … Their history is kept if you switch back." with "Change it" / "Cancel"); Cancel stores nothing and keeps the form; Save waits until the log and the repertoire are read, so the question cannot be skipped. Without the opening data, the three fields are disabled with "Coverage, depth and advantage stop need the opening data, which could not be loaded." and saving keeps their stored values (`OpeningState` from `App`). The form follows the stored settings (liveQuery through `watchStored`; `followStored` in `settings-form.ts`): an unedited form refills; an edited one shows "Settings changed elsewhere; reload them" and Save is disabled until you reload them.
- Ranges: no "off" for the advantage stop in the app (`> 100` no longer valid in `settings.ts`, so a stored or imported value above 90 is out of range; core keeps its meaning); coverage 10–10 000 (screen, `withDefaults`, backups; non-whole values still accepted as before).
- Backups: pick ids must be safe integers; `importAll` renumbers picks 1..n in id order (the earlier pick still wins; the store's key generator never jumps to a huge id). `exportedAt`, log `ts` and accepted `ts` must be times from 0 to 8.64e15. Tests: a pick id of `Number.MAX_SAFE_INTEGER` imports and `addPick` still works, also after another import; 2**53, 1e300 and negative times are refused.
- Credits: "Stockfish.js 19.0.1 by Nathan Rugg (© Chess.com, LLC)", linked at the `v19.0.1` tag of nmrugg/stockfish.js (the tag exists: `8d9ca57`, release "stockfish 19.0.1", 2026-10-10). The cburnett pieces by Colin M.L. Burnett: chessground ships them embedded in `chessground.cburnett.css` with no licence of their own (the package is GPL-3.0-or-later); Lichess's COPYING.md credits the set GPLv2+. Both said in About and the README.
- `copy-stockfish.mjs` runs once as `pree2e` (pnpm runs pre-scripts, as for `predev`/`prebuild`), not inside each Playwright web server. The export's object URL is revoked after 60 s.
- Manual check (throwaway Playwright script, deleted, against `vite preview` of the `/openchess/` build on port 4194, service workers allowed): after a Sicilian lesson (8 learned), lesson length 3 saved at once; coverage 1 in 20 asked "This removes 4 learned cards …", depth 2 asked "This removes 5 learned cards …"; a save from a second tab while this form was edited showed "Settings changed elsewhere; reload them" with Save disabled, and "reload them" took the stored values. A changed `sw.js` showed "New version — Reload" with a waiting worker; Reload left no worker waiting and no bar. It found one bug, fixed: an edit right after your own save was taken for a change made elsewhere (the form now takes the saved values as its base when the save ends).
- Playwright: 4 tests — the drill test now also asks at Settings (depth 1: Cancel keeps the counts, "Change it" saves, depth 12 again saves at once and the counts return), and a second chromium test loads Settings with the bundle request aborted (the three fields disabled with the note; "New cards a day" saves).

Later (Task 16 or after Milestone 0; Task 12 review): a SAN text input on the drill as the keyboard path for moves (the board takes only the mouse or touch).

After Task 16: the founder turns on GitHub Pages (Settings → Pages → Source: GitHub Actions) **before** pushing `main`, otherwise the first run fails at `configure-pages` (if it does, re-run the workflow by hand); then the founder fast-forwards `main` and pushes; I watch the deploy and open the live URL in the Browser pane.

### Task 17: Fixes before Milestone 0 (whole-branch review)

**Basis:** DIRECTIVES 1.16 (§4.2 "Building by hand", §4.4 minimum sample, §10 Backup) and shaping Q21. One commit: `feat(web): fixes before Milestone 0 — remove a pick, keep storage, honest counts, game counts, show edited cards`.

- [x] **1. Remove a pick.** Each pick on the Repertoire screen has "Remove pick" (accessible name "Remove pick {name} as {White|Black}"). `pickDropped(data, eco, view, states, pickId)` (`repertoire-store.ts`) builds the repertoire without the pick and counts the dropped cards with a state in `replay(log)`; with any, `EditFlow<number>` asks the builder's question ("This removes {n} learned cards from your repertoire. Their history is kept if you switch back." with "Change it" / "Cancel"), otherwise the pick goes at once. The button waits until the log is read, so the question cannot be skipped. `removePick(id)` deletes only the `picks` row: the log and the accepted entries stay, so adding the pick again (with a new id) brings back the same cards with their history. Tests: store (fake-indexeddb: log and accepted untouched; on the committed bundle, re-adding gives the same Black keys), `EditFlow` (Cancel keeps the pick; no learned card → removed at once), e2e (the question, then Cancel).
- [x] **2. Keep storage, show the last export.** `keepStorage()` (`src/data/keep-storage.ts`) asks `navigator.storage.persist()` once per page load (skipped when `persisted()` is already true), after a pick is added (Openings) or when a session starts (Drill), guarded and never throwing; the answer is ignored. The time of each successful export (`clock.ts` `now()`) goes to `localStorage` (`opening-trainer:last-export`, `src/data/last-export.ts`), not to the `settings` table: `importAll` clears that table in its transaction, which would wipe the record, and the time describes this browser's copy, not your data, so it stays out of backups. Home: "Last export: {YYYY-MM-DD}" (`localDate`, as in backup file names) or "No export yet", then " · Back up" linking to `#/backup`. Tests: `keep-storage.test.ts`, `last-export.test.ts`, `backup.test.ts` (not in an export; an import leaves it), e2e (No export yet, then the export's date).
- [x] **3. Honest Home counts.** `todayCounts(rep, lessons, log, s, now)` (`drill.ts`) counts the `new` steps of `buildSession`'s `lesson-intro` items, so whole lessons in order, the first misfit stops (1.9), within `newCardsLeft`; it can be 0 with the allowance unused. Wording unchanged. Home recomputes on `visibilitychange` (visible), window `focus` and every 60 s while visible (`src/ui/refresh.ts` `watchRefresh`). Tests: `drill.test.ts` (one 3-card lesson → 3, the session introduces 3; all introduced → 0; eight introduced elsewhere today → the lesson does not fit → 0; newPerDay 2 on an empty day → the cut lesson, 2; on the committed bundle Home's count equals what the next session introduces), `refresh.test.ts`, e2e (Home's count equals the cards each of the first two sessions introduces).
- [x] **4. Game counts in the builder and the game-data line.** Core: `gamesText(n)` ("1 game", "1,234 games"); `gameDataLine(data, key, ply, minGames)`: "Next move at your level: 1…c5 in 28% of 1,000 games (from game data)", and from fewer than `minGames` games "Next move at your level: 2…Nc6, few games (12) (from game data)"; `PositionView.games` (the in-band games every share rests on). Builder rows (`builder-text.ts`, `MIN_GAMES` = 50): your move "40% of 2,500 games; results from 1,000 games: White 50%, draws 10%, Black 40%; engine +0.3, 55% for you (from game data)", below 50 "few games ({n})" in place of the share ("Few games (40)") or of the W/D/B split ("results from few games (12)"); a reply "60% of 2,500 games, reached in about 1 in 2 games (from game data)" or "Few games (40) (from game data)". Core tests first, then web.
- [x] **5. An edited learned card is shown once.** Core first: `buildSession(…, dayStart, edits)` takes `edits` (position → time its accepted moves were last changed by an edit; the drill passes the accepted entries with source `edited`). A card with a state whose edit is later than its last log entry, and whose first accepted move differs from the move of its latest `introduced` or `shown` entry (see the notes), gets a `show` item (new item kind) before the reviews: the line plays itself to the card, whose step is `new`; the runner logs it `{ grade: null, assisted: true, flags: ['shown'] }`. `applyEntry`/`replay` already treat any grade-`null` entry other than an introduction as no change (now documented, with tests and a property: shown entries anywhere never change the replay; `appendEntry` = `replay` with `shown` in the generated flags); `newCardsLeft` does not count them. Show items do not count toward the session size and are capped at it: the most reached, ties in repertoire order, shown in repertoire order (the due-card rule, 1.9). Once shown, the card's last entry is after the edit, so it is not shown again. The drill reuses the introduction UI ("Play {move}", the reason panel with "Your choice") and the lesson rule for Wikibooks (the page after the move); a `shown` entry writes no accepted move and is no learned card in the summary. `parseBackup` checks flags only as strings, so it reads `shown` (test added). e2e (Review Focus 5): after the edit, the next session shows the new move once (prompt `new`, "Your choice", the Wikibooks panel), then the card's review keeps its history; the backup holds one `shown` entry for it, and a month later the restored session asks it without showing it again.

Task 17 notes:
- Refined after review (founder: "when you change the move of a card you've already learned"; commit after `bb063e8`): a show also needs the card's first accepted move (`accepted[0]`, the move the drill expects first) to differ from the `move` of its latest `introduced` or `shown` entry; a card with no such entry counts as changed. The edit-time condition stays, so an old edit is not shown again. So "Also accept", removing a second accepted move, and a change that is undone (1…e5 then back to 1…c5 in the smoke test) show nothing; core tests for each, and the e2e asserts the undone card after 1.e4 is not shown and has no `shown` entry.
- `reasonText(r, meta, picks, minGames)`: a share resting on fewer than `minGames` in-band games from the position (`games / share`, rounded) reads "Played at rapid, 800–999, few games (40), engine +0.3 (from game data)" (no engine part without an evaluation); at or above `minGames` the line is unchanged, with no count ("Played in 28% of games at rapid, 800–999, engine +0.3 (from game data)").
- `lineEndText` keeps its plain numbers ("248.5 of 385 games"); only the new texts group thousands with commas.
- Manual check (throwaway Playwright scripts, deleted, against `vite preview` of a base-`/` build on port 4195, service workers blocked, Lichess and Wikibooks aborted): Black Sicilian → Home "0 cards due | 8 new cards left today | No export yet · Back up"; the session learned 8; Home then "0 new cards left today", and ten minutes later, with Home left open (no navigation), "8 cards due" from the timer. Builder rows read "70% of 938,224 games, reached in almost every game (from game data)" and, after 1.e4 e5 2.Nf3 Nc6, "under 1% of 137,298 games; results from few games (39); engine −0.8, 43% for you (from game data)". Editing the learned card after 1.e4 c5 2.Nf3 to 2…d6 asked "This removes 2 learned cards …"; the next session's prompts at that card were `new` then `due`, and the session after did not ask it. "Remove pick Sicilian Defense as Black" asked "This removes 8 learned cards …", Cancel kept it; a White King's Pawn Game pick (65 cards, none learned) was removed at once. `persist()` (stubbed to count) was called once after adding a pick and not again when a session started in the same page load. Export gave `opening-trainer-backup-2026-12-06.json` and Home "Last export: 2026-12-06 · Back up"; `localStorage` held only `opening-trainer:last-export`.

Task 17 review fixes (DIRECTIVES 1.17, founder's decisions; one commit each):
- [x] **A card shown in a session is not asked in it again** (founder: "Skip it this session"; `5dd2228`). `buildSession` passes the shown keys to `reviewItems`: they are no `due` items in that session, and on other lines they are `auto`, not `check`. The drill passes them to `learningItems` too, so a shown card is not asked as a learning step either. Showing leaves the schedule as it was, so the card stays due and the next session asks it. Tests: core (one card with both a show and a due review: shown only; the next `buildSession` after the `shown` entry asks it as due), `drill.test.ts` (Review Focus 5 now: shown, then only the other card reviewed; the next session asks it as due, the old move gets the slip offer; a shown card in its learning step is not asked), e2e (after the edit the card is shown once and never asked in that session; the next session asks it as `due`).
- [x] **Removing a pick switches learned moves that came only from it** (founder: "Switch to the remaining pick"). Core `pickRemovalSwitches(removed, remaining, accepted)`: an `introduced` entry whose first move is the removed pick's line move at that key, where the first remaining pick of the same side (by id) with a line move there plays a different one, becomes `{ moves: [that move], source: 'introduced' }`; `edited` entries never switch. `removePick(id, ts)` deletes the pick and stores the switched entries at `ts` in one Dexie transaction over `picks` and `repertoire`; `pickDropped` counts drops with the switches applied, so the question appears when learned cards drop. The drill now feeds every stored accepted entry's time to the show check (not only `edited` ones): an introduction stores the move it logs, so the move comparison never shows it, and a switched card (stored after its last log entry, with a new move) is shown once. Tests: core (Sicilian id 1 + French id 2 with 1…c5 learned → 1…e6, the Sicilian cards drop; `edited` untouched; no remaining line move there → untouched; White Italian → Scotch switches only 3.Bc4; nothing learned → no change), store on the committed bundle (`pickDropped` counts the card after 2.Nf3; pick removal and switch together; a failed write keeps both; your own choice stays; the next session shows the card after 1.e4 with 1…e6). A pick added again gets a new, higher id; that order is left as it is.
- [x] **Home refreshes once when you return to the tab.** `watchRefresh` collapses `visibilitychange` and `focus` within `SETTLE_MS` = 250 ms of the first into one refresh, 250 ms after it; stopping also clears a refresh still waiting. Tests: `refresh.test.ts` with fake timers.
