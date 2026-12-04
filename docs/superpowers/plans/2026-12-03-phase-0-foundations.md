# Phase 0 — Foundations Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A cloneable AGPL-3.0 pnpm monorepo whose `core` package produces §4.1 position keys and loads the 3,865 ECO lines into a position graph where transpositions are one node.

**Architecture:** `packages/core` is plain TypeScript on chessops, consumed from source (no build step). Position keys are 4-field EPD strings produced by one function. The ECO TSVs are vendored and parsed by pure functions. Replaying them builds a `Map<PositionKey, EcoNode>` graph. `apps/web` is an empty React + Vite shell. `tools/pipeline` holds only a README.

**Tech Stack:** Node 24, pnpm workspaces, TypeScript (strict), Vitest, fast-check, chessops, React + Vite.

**Spec:** `docs/shaping/phase-0.md` (selected shape S = K-A + E-A + G-A) and `DIRECTIVES.md` v1.1 §4.1, §10, §11, §14.

## Global Constraints

- Licence AGPL-3.0, verbatim text from `https://www.gnu.org/licenses/agpl-3.0.txt`.
- Package names `@opening-trainer/core`, `@opening-trainer/web`; pipeline folder `tools/pipeline`.
- Position key = "normalised FEN with piece placement, side to move, castling rights and en passant square (only when a capture is actually possible); no move counters" (§4.1).
- ECO data: lichess-org/chess-openings `a.tsv`…`e.tsv` at commit `48a8c0e733facfdc9a3723fe882e51ec28014074`, CC0, credited.
- `core`: no UI, no `Date.now()`, no `Math.random()`, no `node:fs` in `src/` (tests may use `node:fs`).
- No AI-generated chess explanations anywhere (principle 3). Test fixture names describe mechanics only.
- Nothing from Phase 1+ (no FSRS, bundle, sql.js, board, Tailwind, PWA).
- Tests are deterministic: fast-check runs with a fixed seed (`20261203`, 200 runs) unless `FC_SEED` is set.
- One commit per task on branch `phase-0`. Every commit message ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Before each commit: run the task's verification command and show its output.

## Review Focus

1. FEN with extra or surrounding whitespace (`"  rnbqkbnr/... w KQkq -  "`): should give the same key as the clean FEN. Test in Task 3.
2. Invalid or impossible FEN (garbage, two white kings, side not to move in check): `normaliseKey` returns `{ ok: false }` and does not throw. Test in Task 3.
3. SAN with check, mate or annotation suffixes (`Bb5+`, `Qxf7#`, `e4!?`): replays like the bare move. Test in Task 4.
4. TSV with CRLF line endings or a trailing blank line (Windows checkout): parses to the same lines. Test in Task 5, plus `.gitattributes` forcing LF.
5. An illegal move inside an ECO line: `buildEcoGraph` returns an error naming file, line number, ply and SAN, and does not crash. Test in Task 6.

## File map

```
.gitignore  .gitattributes  LICENSE  README.md  CLAUDE.md
package.json  pnpm-workspace.yaml  tsconfig.base.json
DIRECTIVES.md  KICKOFF_PROMPT.md            (existing, committed as-is)
docs/shaping/phase-0.md  docs/superpowers/plans/2026-12-03-phase-0-foundations.md
fixtures/position-keys.json                 golden FEN → key cases, shared with the pipeline later
tools/pipeline/README.md
apps/web/{package.json, tsconfig.json, vite.config.ts, index.html, src/main.tsx, src/App.tsx}
packages/core/
  package.json  tsconfig.json  vitest.config.ts  test/setup.ts   (fast-check seed)
  src/index.ts           public exports
  src/result.ts          Result<T, E>
  src/position-key.ts    PositionKey, positionKey, normaliseKey
  src/replay.ts          replaySan, keyAfterMoves
  src/eco/parse.ts       EcoLine, parseEcoTsv, sansFromMovetext
  src/eco/graph.ts       EcoNode, EcoEdge, EcoGraph, buildEcoGraph
  data/eco/{a,b,c,d,e}.tsv  data/eco/SOURCE.md
  test/position-key.test.ts  test/position-key.property.test.ts
  test/arbitraries.ts    random legal game generator
  test/replay.test.ts  test/eco-parse.test.ts  test/eco-graph.test.ts
  test/eco-data.ts       reads vendored TSVs from disk (test-only)
```

## Prerequisites (founder installs; not done by the agent)

- `pnpm`: `corepack enable pnpm` (Node 24.16 ships corepack 0.35). Needed from Task 1.
- `duckdb`: `brew install duckdb`. Not used until Phase 1.
- `typescript-language-server`: `npm install -g typescript-language-server typescript`. Editor/LSP support only.

---

### Task 1: Repository skeleton

**Files:**
- Create: `.gitignore`, `LICENSE`, `README.md`, `package.json`, `pnpm-workspace.yaml`, `tsconfig.base.json`, `tools/pipeline/README.md`
- Commit as-is: `DIRECTIVES.md`, `KICKOFF_PROMPT.md`, `docs/`

**Interfaces:**
- Produces: root scripts `test` = `pnpm -r test`, `typecheck` = `pnpm -r typecheck`, `build` = `pnpm -r build`; `tsconfig.base.json` that packages extend (`strict`, `noUncheckedIndexedAccess`, `target`/`lib` ES2022, `module` ESNext, `moduleResolution` Bundler, `verbatimModuleSyntax`, `skipLibCheck`).

- [ ] **Step 1:** `git init -b main`, `git commit --allow-empty -m "chore: initial empty commit"`, `git switch -c phase-0`.
- [ ] **Step 2:** Download `LICENSE` with `curl -fsSL https://www.gnu.org/licenses/agpl-3.0.txt -o LICENSE`. Check: `head -1 LICENSE` shows `GNU AFFERO GENERAL PUBLIC LICENSE`.
- [ ] **Step 3:** Write `.gitignore`: `node_modules/`, `dist/`, `coverage/`, `*.tsbuildinfo`, `.vite/`, `.DS_Store`, `__pycache__/`, `.venv/`, `*.duckdb`, `*.duckdb.wal`, `*.parquet`.
- [ ] **Step 4:** Write root `package.json` (`"private": true`, `"packageManager": "pnpm@<installed version>"`, `"engines": { "node": ">=24" }`, the three scripts), `pnpm-workspace.yaml` (`packages/*`, `apps/*`), `tsconfig.base.json`.
- [ ] **Step 5:** Write `README.md`: one-paragraph goal (from §1, "what to study next, when to stop, and why each move is played"), status "Phase 0", folder layout, commands, licence, data credits (ECO dataset CC0, lichess-org/chess-openings). Write `tools/pipeline/README.md`: purpose (§9 offline Python + DuckDB build of the bundles), "empty until Phase 1".
- [ ] **Step 6: Verify:** `pnpm install` exits 0. `git status --short` lists only the intended files.
- [ ] **Step 7: Commit** `chore: repository skeleton, AGPL-3.0 licence, pnpm workspace`.

### Task 2: Empty web app

**Files:** Create `apps/web/{package.json, tsconfig.json, vite.config.ts, index.html, src/main.tsx, src/App.tsx}`.

**Interfaces:**
- Produces: `@opening-trainer/web` with scripts `dev` = `vite`, `build` = `tsc --noEmit && vite build`, `typecheck` = `tsc --noEmit`.

- [ ] **Step 1:** `pnpm --filter @opening-trainer/web add react react-dom` and `add -D vite @vitejs/plugin-react typescript @types/react @types/react-dom` (latest versions). Write the files by hand, not with `create vite`, so there is no boilerplate. `App` renders `<h1>Opening Trainer</h1>` and nothing else.
- [ ] **Step 2: Verify:** `pnpm --filter @opening-trainer/web build` exits 0 and writes `apps/web/dist/index.html`.
- [ ] **Step 3: Commit** `chore(web): empty React + Vite app`.

### Task 3: Position keys (`positionKey`, `normaliseKey`) with golden fixtures

**Files:**
- Create: `packages/core/{package.json, tsconfig.json, vitest.config.ts}`, `test/setup.ts`, `src/index.ts`, `src/result.ts`, `src/position-key.ts`, `fixtures/position-keys.json`
- Test: `packages/core/test/position-key.test.ts`

**Interfaces:**
- Produces:
  - `type Result<T, E> = { ok: true; value: T } | { ok: false; error: E }`, helpers `ok(value)`, `err(error)` (`src/result.ts`)
  - `type PositionKey = string & { readonly __brand: 'PositionKey' }`
  - `positionKey(pos: Position): PositionKey` (chessops `Position` from `chessops/chess`). The one key producer: `makeFen(pos.toSetup(), { epd: true })`.
  - `interface KeyError { input: string; reason: string }`
  - `normaliseKey(fen: string): Result<PositionKey, KeyError>`: trims, `parseFen` (accepts 4 or 6 fields), `Chess.fromSetup`, then `positionKey`.
- Package: `@opening-trainer/core`, `"type": "module"`, `"exports": { ".": "./src/index.ts" }`, scripts `test` = `vitest run`, `typecheck` = `tsc --noEmit`. Deps: `chessops`; dev: `typescript vitest fast-check`.
- `test/setup.ts`: `fc.configureGlobal({ seed: Number(process.env.FC_SEED ?? 20261203), numRuns: 200 })`, registered as `setupFiles` in `vitest.config.ts`.

- [ ] **Step 1: Write `fixtures/position-keys.json`** as `[{ "case": string, "fen": string, "key": string }]` with exactly these cases:

| case | fen | key |
|---|---|---|
| start position, counters dropped | `rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1` | `rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -` |
| other counters, same key | `rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 12 40` | same as above |
| en passant dropped: no capture possible (1. e4) | `rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1` | `rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq -` |
| en passant kept: capture legal (1. e4 c5 2. e5 d5) | `rnbqkbnr/pp2pppp/8/2ppP3/8/8/PPPP1PPP/RNBQKBNR w KQkq d6 0 3` | `rnbqkbnr/pp2pppp/8/2ppP3/8/8/PPPP1PPP/RNBQKBNR w KQkq d6` |
| en passant dropped: capturing pawn pinned along the rank | `8/8/8/KPp4r/8/8/8/4k3 w - c6 0 1` | `8/8/8/KPp4r/8/8/8/4k3 w - -` |
| castling right without its rook is cleaned | `r3k2r/8/8/8/8/8/8/R3K3 w KQkq - 0 1` | `r3k2r/8/8/8/8/8/8/R3K3 w Qkq -` |
| transposition: 1. d4 Nf6 2. c4 e6 = 1. c4 e6 2. d4 Nf6 | `rnbqkb1r/pppp1ppp/4pn2/8/2PP4/8/PP2PPPP/RNBQKBNR w KQkq - 0 3` | `rnbqkb1r/pppp1ppp/4pn2/8/2PP4/8/PP2PPPP/RNBQKBNR w KQkq -` |

- [ ] **Step 2: Write the failing tests** in `test/position-key.test.ts`:
  - `it.each(fixtures)('normaliseKey: $case')`: `expect(normaliseKey(fen)).toEqual({ ok: true, value: key })`.
  - `'accepts a 4-field key as input'`: for every fixture, `normaliseKey(key)` equals `{ ok: true, value: key }`.
  - `'ignores surrounding and repeated whitespace'`: `normaliseKey('  ' + fen.replace(/ /g, '  ') + '\n')` equals the clean result (Review Focus 1).
  - `'rejects invalid input without throwing'`: for `''`, `'not a fen'`, `'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNK w - -'` (two white kings), `'4k2R/8/8/8/8/8/8/4K3 w - -'` (black king in check on white's turn): `result.ok === false` and `result.error.input` equals the input (Review Focus 2).
  - `'positionKey of the start position'`: `positionKey(Chess.default())` equals the first fixture's key.
- [ ] **Step 3: Run** `pnpm --filter @opening-trainer/core test`. Expected: FAIL, module `../src/position-key` not found.
- [ ] **Step 4: Implement** `src/result.ts` and `src/position-key.ts` with the signatures above. Export them from `src/index.ts`. Read the fixtures in the test with `JSON.parse(readFileSync(new URL('../../../fixtures/position-keys.json', import.meta.url), 'utf8'))`.
- [ ] **Step 5: Verify:** `pnpm --filter @opening-trainer/core test` all pass; `pnpm --filter @opening-trainer/core typecheck` exits 0. If a fixture key disagrees with chessops, stop and investigate with `systematic-debugging`. Do not edit the fixture to match the code.
- [ ] **Step 6: Commit** `feat(core): position keys with golden fixtures`.

### Task 4: Move replay and key property tests

**Files:**
- Create: `packages/core/src/replay.ts`, `packages/core/test/arbitraries.ts`
- Test: `packages/core/test/replay.test.ts`, `packages/core/test/position-key.property.test.ts`

**Interfaces:**
- Consumes: `positionKey`, `normaliseKey`, `Result` (Task 3).
- Produces:
  - `interface ReplayError { ply: number /* 1-based */; san: string; reason: string }`
  - `replaySan(sans: readonly string[], from?: Position): Result<Position, ReplayError>`: strips trailing `[+#!?]+` from each SAN, uses chessops `parseSan`, plays on a clone (never mutates `from`; default `Chess.default()`).
  - `keyAfterMoves(sans: readonly string[], from?: Position): Result<PositionKey, ReplayError>`
  - test-only `arbRandomGame(): fc.Arbitrary<{ start: Position; moves: Move[]; end: Position }>`: from `Chess.default()`, `fc.array(fc.nat(), { maxLength: 60 })`; each nat picks `legalMoves[nat % length]` from a deterministically sorted list (sort by `makeUci`); stops early at game end.

- [ ] **Step 1: Write failing example tests** in `test/replay.test.ts`:
  - `keyAfterMoves(['d4','Nf6','c4','e6'])` and `keyAfterMoves(['c4','e6','d4','Nf6'])` both equal the transposition fixture's key.
  - `keyAfterMoves(['e4','e5','Bc4','Nc6','Qh5','Nf6','Qxf7#'])` is ok; `keyAfterMoves(['e4!?','e5','Bb5+'])` equals `keyAfterMoves(['e4','e5','Bb5'])` (Review Focus 3).
  - `keyAfterMoves(['e4','e5','Ke3'])` equals `{ ok: false, error: { ply: 3, san: 'Ke3', reason: expect.any(String) } }`.
  - `replaySan(['e4'], pos)` leaves `pos` unchanged (compare `positionKey(pos)` before and after).
- [ ] **Step 2: Write failing property tests** in `test/position-key.property.test.ts`:
  - `'normalising twice changes nothing'`: for `arbRandomGame()`, with `k = positionKey(end)`: `normaliseKey(k)` is `ok(k)`, and `normaliseKey(makeFen(end.toSetup()))` (full FEN with counters) is `ok(k)`.
  - `'transposed move orders give the same key'`: from `end`, enumerate triples `(m1, r, m2)` where `m1` and `m2` are moves of the side to move and `r` a reply, all three non-capture, non-pawn, non-castling, and `m1`/`m2` touch disjoint from/to squares. Pick one by `fc.nat()` index (`fc.pre` when none exist). When both `m1 r m2` and `m2 r m1` are legal, their keys are equal.
  - `'a piece that goes out and back leaves the key unchanged'`: from `end`, when its key has no en passant field, pick a non-capture knight, bishop or queen move `m` and a non-capture knight, bishop or queen reply `r`. When the reverses of `m` and `r` are legal in turn, the key after the four plies equals the start key, even though the counters differ.
- [ ] **Step 3: Run** `pnpm --filter @opening-trainer/core test`. Expected: FAIL, `replaySan` not exported.
- [ ] **Step 4: Implement** `src/replay.ts` and `test/arbitraries.ts`; export `replaySan`, `keyAfterMoves`, `ReplayError` from `src/index.ts`.
- [ ] **Step 5: Verify:** all tests pass with the default seed, and again with `FC_SEED=1 pnpm --filter @opening-trainer/core test`. The run report shows the property tests did not skip every case (fast-check fails on too many `fc.pre` rejections). Typecheck exits 0.
- [ ] **Step 6: Commit** `feat(core): SAN replay and position-key property tests`.

### Task 5: Vendored ECO data and parser

**Files:**
- Create: `packages/core/data/eco/{a,b,c,d,e}.tsv`, `packages/core/data/eco/SOURCE.md`, `.gitattributes`, `packages/core/src/eco/parse.ts`, `packages/core/test/eco-data.ts`
- Test: `packages/core/test/eco-parse.test.ts`

**Interfaces:**
- Produces:
  - `interface EcoLine { eco: string; name: string; pgn: string; sans: string[]; source: { file: string; line: number } }` (`line` = 1-based line in the TSV, header is line 1)
  - `sansFromMovetext(pgn: string): string[]`: splits on whitespace, drops move-number tokens matching `/^\d+\.+$/`.
  - `interface EcoParseError { file: string; line: number; reason: string }`
  - `parseEcoTsv(text: string, file: string): Result<EcoLine[], EcoParseError>`: header must be exactly `eco\tname\tpgn`; splits on `/\r?\n/`; skips empty lines; each row needs exactly 3 tab-separated fields.
  - test-only `loadVendoredEco(): EcoLine[]`: reads the five files with `node:fs`, parses, throws on error.

- [ ] **Step 1:** Download the five files from `https://raw.githubusercontent.com/lichess-org/chess-openings/48a8c0e733facfdc9a3723fe882e51ec28014074/{a..e}.tsv` into `packages/core/data/eco/`. Write `SOURCE.md` (repository URL, commit SHA, commit date 2026-11-20, CC0 1.0, "Credit: Lichess contributors, lichess-org/chess-openings"). Write `.gitattributes` with `*.tsv text eol=lf`.
- [ ] **Step 2: Write failing tests** in `test/eco-parse.test.ts`:
  - `'loads all 3,865 lines'`: `loadVendoredEco()` has length `3865`; per file `a` 823, `b` 781, `c` 1250, `d` 644, `e` 367.
  - `'parses a row'`: first line of `a.tsv` equals `{ eco: 'A00', name: 'Amar Opening', pgn: '1. Nh3', sans: ['Nh3'], source: { file: 'a.tsv', line: 2 } }`.
  - `'CRLF and trailing blank lines parse the same'`: `parseEcoTsv(text.replace(/\n/g, '\r\n') + '\r\n\r\n', 'a.tsv')` deep-equals `parseEcoTsv(text, 'a.tsv')` (Review Focus 4).
  - `'rejects a wrong header'` and `'rejects a row without 3 fields, naming its line'`: `{ ok: false, error: { file: 'x.tsv', line: 3 } }` (`toMatchObject`) for a two-row input whose second data row has 2 fields.
  - `sansFromMovetext('1. e4 e5 2. Nf3 Nc6 3... a6')` equals `['e4','e5','Nf3','Nc6','a6']`.
- [ ] **Step 3: Run:** expected FAIL, `parseEcoTsv` not exported.
- [ ] **Step 4: Implement** `src/eco/parse.ts` and `test/eco-data.ts`. Export the parser and types from `src/index.ts`.
- [ ] **Step 5: Verify:** core tests and typecheck pass. `git check-attr eol packages/core/data/eco/a.tsv` shows `lf`.
- [ ] **Step 6: Commit** `feat(core): vendor ECO lines (CC0) and TSV parser`.

### Task 6: ECO position graph

**Files:**
- Create: `packages/core/src/eco/graph.ts`
- Test: `packages/core/test/eco-graph.test.ts`

**Interfaces:**
- Consumes: `EcoLine` (Task 5), `replaySan`, `positionKey` (Tasks 3–4).
- Produces:
  - `interface EcoEdge { san: string; uci: string; to: PositionKey }`: `san` from chessops `makeSan` (canonical), `uci` from `makeUci`.
  - `interface EcoNode { key: PositionKey; ply: number /* shortest distance from start */; edges: EcoEdge[] /* unique by uci */; parents: PositionKey[] /* unique */; opening?: EcoLine }`
  - `interface EcoGraph { root: PositionKey; nodes: ReadonlyMap<PositionKey, EcoNode> }`
  - `type EcoBuildError = { kind: 'illegal-move'; file: string; line: number; ply: number; san: string } | { kind: 'duplicate-end'; key: PositionKey; lines: [EcoLine, EcoLine] }`
  - `buildEcoGraph(lines: readonly EcoLine[]): Result<EcoGraph, EcoBuildError>`: for each line, walk its moves from the start position, get-or-create a node per key, add the edge and the parent, keep the minimum `ply`; set `opening` on the end node; a second line ending on a node that already has `opening` is `duplicate-end`.

- [ ] **Step 1: Write failing tests** in `test/eco-graph.test.ts`. Synthetic lines use neutral names (`'Line A'`, `'Line B'`) and ECO code `'X00'`:
  - `'transposed lines share one node'`: lines `1. d4 Nf6 2. c4 e6` and `1. c4 e6 2. d4 Nf6 3. Nc3` → the node at the transposition fixture key has `parents.length === 2`, `ply === 4`, `opening.name === 'Line A'`; `nodes.size === 9` (root + 3 + 3 + 1 shared + 1).
  - `'illegal move is reported, not thrown'`: line `1. e4 e5 2. Ke3` from `t.tsv` line 2 → `{ ok: false, error: { kind: 'illegal-move', file: 't.tsv', line: 2, ply: 3, san: 'Ke3' } }` (Review Focus 5).
  - `'two lines ending on one position is an error'`: `1. d4 Nf6 2. c4 e6` and `1. c4 e6 2. d4 Nf6` → `kind: 'duplicate-end'`.
  - Real data, built once in `beforeAll` from `loadVendoredEco()`:
    - `'every line resolves to a position key'`: result ok, and for every line `graph.nodes.get(keyAfterMoves(line.sans).value)?.opening` is that line.
    - `'3,865 named positions'`: count of nodes with `opening` is `3865`.
    - `'transpositions merge'`: at least one node has `parents.length >= 2`, and `nodes.size` is less than `1 + total plies over all lines`. Then pin the exact number of nodes with two or more parents as a golden constant, after checking one of them by hand and naming it in a test comment (move orders only, no prose about the opening).
    - `'root is the start position with ply 0'`.
- [ ] **Step 2: Run:** expected FAIL, `buildEcoGraph` not exported.
- [ ] **Step 3: Implement** `src/eco/graph.ts`; export it from `src/index.ts`.
- [ ] **Step 4: Verify:** all core tests and typecheck pass. Print the real-data build time from the test output. It should stay under 2 s; note it in the commit body.
- [ ] **Step 5: Commit** `feat(core): ECO position graph with merged transpositions`.

### Task 7: CLAUDE.md and whole-repo check

**Files:** Create `CLAUDE.md`.

- [ ] **Step 1:** Write `CLAUDE.md` (≤ 60 lines): pointer to `DIRECTIVES.md` as the source of truth and "§3 decisions are not reopened without the founder"; stack (from §10, marking what exists now); commands (`pnpm install`, `pnpm test`, `pnpm typecheck`, `pnpm build`, `pnpm --filter @opening-trainer/core test`, `FC_SEED=<n>` to vary property tests); folder layout; the §14 rules (shape → breadboard → plan; test first in `core` with fast-check invariants; simulate before changing §5; Playwright smoke at Milestone 0; verify before claiming done; root-cause debugging; small branches and short PRs; keep CLAUDE.md in step); hard rules (no AI-generated chess explanations; `core` stays pure; position keys come only from `positionKey`; ECO data pinned per `data/eco/SOURCE.md`).
- [ ] **Step 2: Verify:** from a clean state, `pnpm install && pnpm typecheck && pnpm test && pnpm build` all exit 0. Show the full test summary.
- [ ] **Step 3: Commit** `docs: CLAUDE.md`.
