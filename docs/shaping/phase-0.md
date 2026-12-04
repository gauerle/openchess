# Phase 0 — Foundations: Shaping

Source of truth: `DIRECTIVES.md` v1.1 (§3 decisions are not reopened here).

## Frame

### Source

> Today's goal is Phase 0 — Foundations (§13), nothing beyond it:
> 1. Set up the repository. `git init`, an AGPL-3.0 `LICENSE`, a short `README.md` and a `.gitignore`. A pnpm workspace with `packages/core` (TypeScript, Vitest, fast-check) and an empty `apps/web` (React + Vite). A `pipeline/` folder for the Python + DuckDB scripts. Leave it empty apart from a README for now.
> 2. Write `CLAUDE.md`. Keep it short: the stack, commands, folder layout, the "how we work" rules from §14, and a pointer to `DIRECTIVES.md`.
> 3. Build the `core` skeleton, test first (`/tdd`): Position keys as specified in the directives, using chessops. Property tests: normalising a key twice changes nothing, and transposed move orders give the same key.
> 4. Load the ECO tree from lichess-org/chess-openings (CC0) into `core`: Tests that the ~3,865 lines load. Every line resolves to a position key. Transpositions merge into one node.

### Problem
- Nothing exists yet: no repository, no workspace, no shared rules for identifying a position.
- Every later phase (bundle, drill, queue) depends on one agreed position key and on the ECO names being attached to positions.

### Outcome
- A repository anyone can clone, licensed AGPL-3.0, whose `core` tests pass offline.
- `core` turns any FEN or move sequence into the one position key from §4.1.
- The 3,865 ECO lines are loaded into a position graph in which transpositions are one node.

## Facts found (spikes, 2026-12-03)

| # | Fact | Source |
|---|------|--------|
| F1 | `a.tsv`…`e.tsv` hold 3,870 rows = 5 headers + **3,865 lines**; columns `eco`, `name`, `pgn`; no malformed rows; no duplicate move orders; 308 names repeat across different move orders | lichess-org/chess-openings @ `48a8c0e` (2026-11-20) |
| F2 | Upstream `bin/gen.py` fails the build on a duplicate EPD, so **no two lines end on the same position**. Transpositions therefore occur at intermediate positions and where one line's end is another line's intermediate position | `bin/gen.py` line 118 |
| F3 | chessops `Position.toSetup()` sets `epSquare` via `legalEpSquare` (only when a legal en passant capture exists); `makeFen(setup, { epd: true })` drops both move counters | chessops `src/chess.ts` l.359, `src/fen.ts` l.300 |
| F4 | python-chess `board.epd()` defaults to `en_passant="legal"` and clean castling rights — same rule as F3, so the pipeline can share golden fixtures | python-chess API |

## Requirements (R)

| ID | Requirement | Status |
|----|-------------|--------|
| R0 | Phase 0 delivers: repository, licence, `core` skeleton with tests, position keys, ECO tree loaded | Core goal |
| R1 | Repository has git, an AGPL-3.0 `LICENSE`, a short `README.md`, a `.gitignore`, a pnpm workspace with `packages/core` and an empty `apps/web` (React + Vite), and a pipeline folder holding only a README | Must-have |
| R2 | A short `CLAUDE.md` gives the stack, commands, folder layout, the §14 rules and a pointer to `DIRECTIVES.md` | Must-have |
| R3 | A position key holds piece placement, side to move, castling rights and the en passant square only when a capture is legal; no move counters | Must-have |
| R4 | Exactly one function in `core` produces keys, and its rules are pinned by fixtures the Python pipeline can reuse later | Must-have |
| R5 | A property test shows that normalising a key twice changes nothing | Must-have |
| R6 | A property test shows that transposed move orders give the same key | Must-have |
| R7 | All 3,865 ECO lines load and each resolves to a position key | Must-have |
| R8 | Positions reached by more than one ECO move order are one node | Must-have |
| R9 | The test suite runs offline and gives the same result every run | Must-have |
| R10 | The ECO data keeps its provenance (exact upstream commit) and credit, as §11 asks | Must-have |
| R11 | `core` has no UI and no hidden clock or randomness (§10) | Must-have |
| R12 | No AI-generated chess explanations anywhere (principle 3, D5) | Must-have |
| R13 | Nothing from Phase 1 or later is built (no bundle, scheduler, FSRS, board UI) | Must-have |
| R14 | The ECO structure can later carry reach probability summed over all paths (§4.3, D12) without being rebuilt | Nice-to-have |

## Shapes

Shape parts that are settled by the directives or the request (no alternatives worth comparing) are listed once in the selected shape. Real choices are compared as component alternatives.

### K: Position key representation

| Part | Mechanism |
|------|-----------|
| K-A | Key = `makeFen(pos.toSetup(), { epd: true })`: 4-field EPD string, branded type `PositionKey` |
| K-B | Key = 64-bit hash (e.g. Zobrist) of the position |

| Req | Requirement | Status | K-A | K-B |
|-----|-------------|--------|-----|-----|
| R3 | A position key holds piece placement, side to move, castling rights and the en passant square only when a capture is legal; no move counters | Must-have | ✅ | ❌ |
| R4 | Exactly one function in `core` produces keys, and its rules are pinned by fixtures the Python pipeline can reuse later | Must-have | ✅ | ❌ |
| R5 | A property test shows that normalising a key twice changes nothing | Must-have | ✅ | ❌ |

**Notes:**
- K-B fails R3/R5: §4.1 specifies a normalised FEN; a hash cannot be normalised again or read back. Hashing is a bundle-size question for Phase 1, if at all.
- K-B fails R4: python-chess and chessops Zobrist keys differ, so fixtures could not be shared.

### E: Where the ECO data comes from

| Part | Mechanism |
|------|-----------|
| E-A | Vendor the five TSV files, pinned to upstream commit `48a8c0e`, under `packages/core/data/eco/` with a `SOURCE.md` (URL, commit, date, CC0 credit). `core` exports a pure `parseEcoTsv(text)`; tests read the files from disk |
| E-B | Tests and app download the TSVs from GitHub at run time |
| E-C | A script pre-replays the TSVs into a generated JSON of keys and names, committed to the repo; `core` loads the JSON |

| Req | Requirement | Status | E-A | E-B | E-C |
|-----|-------------|--------|-----|-----|-----|
| R4 | Exactly one function in `core` produces keys, and its rules are pinned by fixtures the Python pipeline can reuse later | Must-have | ✅ | ✅ | ❌ |
| R7 | All 3,865 ECO lines load and each resolves to a position key | Must-have | ✅ | ✅ | ✅ |
| R9 | The test suite runs offline and gives the same result every run | Must-have | ✅ | ❌ | ✅ |
| R10 | The ECO data keeps its provenance (exact upstream commit) and credit, as §11 asks | Must-have | ✅ | ❌ | ✅ |

**Notes:**
- E-B fails R9 (network in tests) and R10 (moving `master`, no pinned commit).
- E-C fails R4: committed keys are a second copy of the key rules that goes stale whenever the key function changes.

### G: Shape of the ECO tree in `core`

| Part | Mechanism |
|------|-----------|
| G-A | Position graph: `Map<PositionKey, EcoNode>` with a node for **every** position along every line (start position included); each node has its outgoing edges `{ san, uci, to: PositionKey }` (deduplicated) and an optional `opening: { eco, name, pgn }` on positions where a line ends |
| G-B | Move tree keyed by move path (`"e4 e5 Nf3"`), one node per move order |
| G-C | Name index only: `Map<PositionKey, EcoLine>` for line ends, no intermediate positions |

| Req | Requirement | Status | G-A | G-B | G-C |
|-----|-------------|--------|-----|-----|-----|
| R7 | All 3,865 ECO lines load and each resolves to a position key | Must-have | ✅ | ✅ | ✅ |
| R8 | Positions reached by more than one ECO move order are one node | Must-have | ✅ | ❌ | ❌ |
| R14 | The ECO structure can later carry reach probability summed over all paths (§4.3, D12) without being rebuilt | Nice-to-have | ✅ | ❌ | ❌ |

**Notes:**
- G-B fails R8/R14: a transposition becomes two nodes, so reach cannot be summed over paths.
- G-C fails R8/R14: intermediate positions, where most transpositions occur (F2), are missing.

## Selected shape: S = K-A + E-A + G-A

| Part | Mechanism | Flag |
|------|-----------|:----:|
| **S1** | **Repository skeleton** | |
| S1.1 | `git init -b main` with an empty root commit, then work on branch `phase-0` | |
| S1.2 | `LICENSE` = verbatim AGPL-3.0 text from gnu.org; `README.md`; `.gitignore` (Node, Vite, Python, DuckDB files, OS) | |
| S1.3 | Root `package.json` (private, `packageManager` pinned, scripts `test`, `typecheck`, `lint`) + `pnpm-workspace.yaml` (`packages/*`, `apps/*`) + shared `tsconfig.base.json` (strict) | |
| S1.4 | `apps/web`: minimal React + Vite + TypeScript app that builds and renders a placeholder heading; no Tailwind, PWA, board yet (R13) | |
| S1.5 | `tools/pipeline/` with only `README.md` (purpose, §9 pointer, "empty until Phase 1") | |
| **S2** | **`CLAUDE.md`** — stack, commands, layout, §14 rules, pointer to `DIRECTIVES.md`, principle 3 restated | |
| **S3** | **Position keys** (`packages/core/src/position-key.ts`) | |
| S3.1 | `positionKey(pos: Position): PositionKey` — the one producer: `makeFen(pos.toSetup(), { epd: true })` | |
| S3.2 | `normaliseKey(fenOrKey: string): Result<PositionKey>` — parses 4- or 6-field FEN, validates with chessops `Chess.fromSetup`, calls S3.1 | |
| S3.3 | `keyAfterMoves(sans: string[], from?)` — replays SAN (strips `+`/`#`) and returns the key; errors name the failing ply | |
| S3.4 | Golden fixtures `fixtures/position-keys.json` (repo root): FEN in → key out, covering counters dropped, castling cleaned, en passant kept only when legal (including the pinned-pawn case), transpositions | |
| S3.5 | Property tests (fast-check, seeded): idempotence over random legal games; transposition by swapping independent quiet moves of one side; knight out-and-back leaves the key equal to the original | |
| **S4** | **ECO tree** (`packages/core/src/eco/`) | |
| S4.1 | Vendored TSVs + `SOURCE.md` (E-A) | |
| S4.2 | `parseEcoTsv(text): EcoLine[]` — pure, header checked, row errors carry file and line number | |
| S4.3 | `buildEcoGraph(lines): EcoGraph` — replays each line through S3.3, creates/merges nodes by key (G-A), attaches `opening` to the line-end node, fails loudly if two lines end on one key (guards F2) | |
| S4.4 | Tests on the real data: 3,865 lines load; each line's end key exists and carries that line; at least one known transposition (e.g. `1. d4 Nf6 2. c4 e6` and `1. c4 Nf6 2. d4 e6`) is one node with two incoming edges; node count < sum of line lengths | |

No flagged unknowns. There are no screens in Phase 0, so no breadboard was drawn. `/breadboarding` starts in Phase 2.

## Choices decided by the founder (2026-12-03)

| # | Choice | Decision |
|---|--------|----------|
| Q1 | Pipeline folder path: the request said `pipeline/`, §10 says `tools/pipeline` | `tools/pipeline` (follow §10) |
| Q2 | How `core` gets the ECO lines | E-A: vendor the pinned TSVs |
| Q3 | Workspace package names | `@opening-trainer/core`, `@opening-trainer/web` |
