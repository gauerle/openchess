# Opening Trainer — Project Directives

Version 1.17 · 2026-12-06 · Status: approved for version 1 (personal test build)

This document is the source of truth for what we build and why. When code and this document disagree, fix one of them on purpose — never silently.

**Changes in 1.17:** after the review of the fixes before Milestone 0: removing a pick switches the learned moves that came only from it to the remaining picks' moves, never a move you chose yourself (§4.2); a card shown with a changed move is not asked again in that session and stays due for the next one (§5.3) (founder, 2026-12-06).

**Changes in 1.16:** after the whole-branch review of Phase 2: a pick can be removed (asks first when learned cards drop); a learned card whose move you change is shown once with the new move, without resetting its schedule; the app asks the browser to keep its storage and shows the last export date; percentages from fewer than `minGames` games say so; Phase 3 starts with the learner simulator, which first compares the "due today" rule (a card missed in a quiz came back in every session that day), and brings Progress (§5.5). Wording brought in line with the code: reach keeps the first ply a position is reached (§4.3); the fallback below `minGames` comes with several bands (Phase 6); stubs are measured in wikitext bytes (§6); FSRS personalisation is Phase 8 (§4, §5, §6, §10, §13) (founder, 2026-12-06).

**Changes in 1.15:** saving settings that drop learned cards asks first, as the line builder does; a new version of the app is offered with "New version — Reload" and never switches under an open page; no "off" for the advantage stop and no home-screen install before Milestone 0 (§4.2, §10) (founder, 2026-12-06).

**Changes in 1.14:** in the line builder, a change that drops cards you have learned asks first; their history is kept and returns with the line (§4.2) (founder, 2026-12-06).

**Changes in 1.13:** after the explanation-sources spike: lines built from game data (common mistake, good alternative, when, their mistake) come in Phase 3; studies whose authors opt in through a licence line in the study, approved in a list in the repository, come in Phase 5; Wikipedia and public-domain books are not planned (§6, §13) (founder, 2026-12-06).

**Changes in 1.12:** Wikibooks in the drill: a lesson shows the page of the move it teaches; a review shows explanations only after a miss, once the item ends, for your move and the move you played; excerpts are short (first sentences) with a link to the rest, credited as shortened; 2,680 pages counted (§6) (founder, 2026-12-06).

**Changes in 1.11:** the move-order facts list only the replies above your coverage goal, then a count of the rarer ones; each engine number in them names its source (bundle, Lichess cloud, Stockfish, or checkmate/stalemate by the rules); missing the skipped move gets the soft-fail wording when the move played instead is sound (§5.1) (founder, 2026-12-06).

**Changes in 1.10:** storage version 1 has five stores; card state is rebuilt from the log; `imports` comes with game import (§10); cards are named by the position before your move, so the drill never hints at the answer (§5.3) (founder, 2026-12-06).

**Changes in 1.9:** until the priority score (Phase 3), the session takes the due cards you are most likely to meet; new lessons are taken whole in order and the first that does not fit ends the day's new material; session items are in Phase 2 (§5.3, §12, §13) (founder, 2026-12-06).

**Changes in 1.8:** move order: after another sound order and the most played reply, the drill asks for the move you skipped; playing it rejoins the line and is that card's review; "sound" means within 4% of the engine's best everywhere; when the order matters, the slip offer still comes before the answer (§5.1) (founder, 2026-12-06).

**Changes in 1.7:** the schedule counts days in your local day, starting at 04:00; a card is due today when its recall will be below `requestRetention` by the end of your local day; the review log is replayed in time order (§5.2, §5.3) (founder, 2026-12-05).

**Changes in 1.6:** book first: a line never stops at advantage while ECO theory continues after your move; the games counted are all games at your rating that reached the position; with no engine estimate there is no advantage stop (§4.2) (founder, 2026-12-05).

**Changes in 1.5:** the advantage stop uses the expected score at your rating, a blend of the engine over the replies people play (through a curve fitted on games at your rating) and the results of those games (§4.2; spike findings) (founder, 2026-12-05).

**Changes in 1.4:** the advantage stop becomes a practical evaluation against players at your rating, fitted from data over time (§4.2); when a line stops the app points to the next variation (§4.2); move order: the drill shows when the order of your moves matters and when it does not (§5.1) (founder, 2026-12-05).

**Changes in 1.3:** repertoire depth and advantage stop (§4.2); lessons end by length, ECO names label them (§5.3); step-by-step line builder in Milestone 0 (§12) (founder, 2026-12-05).

**Changes in 1.2:** slip button in grading (§5.1); GitHub Pages hosting until Cloudflare (§10); `picks` store (§10).

**Changes in 1.1:** Python + DuckDB pipeline over Lichess's published datasets (replaces Rust); Milestone 0 and an earlier start of daily use; session items defined; outcomes mapped to FSRS grades; cards = positions with a set of accepted moves; lesson-end rule; target retention; data fallbacks; boost formula; Wikibooks mapping rules; technical specs for the bundle, position keys, storage and review log.

---

## 1. Why this exists

Existing tools each solve part of the problem:

| Tool | What it gets right | What it misses |
|---|---|---|
| Listudy | Imports Lichess studies and PGNs, shows comments, drills until it sticks | No real spaced repetition (a 0–5 score per move, no time decay), no point at which a line counts as learned, no limit on when to move on |
| Chessbook | Coverage goal by rating, FSRS, game feedback, ordering by likelihood × forgetting | No explanations of moves; depth feels unlimited when building by hand |
| Chessreps | Many ready-made courses, many drill modes | Poor explanations, no opening rationale |
| Chessable | Written explanations from authors, structured sessions | Paid, follows the author's choices, not your games |
| Hard Lines | Breadth-first drilling | Small project, no explanations |

**Goal:** one place that tells you **what to study next, when to stop, and why each move is played**, driven by what you actually face in your own games.

## 2. Product principles

1. **Always say why.** Every new item shows the reason it was chosen (e.g. "Faced in 18% of your games at 1500", "You left your prep here twice"). No unexplained choices.
2. **Clear limits.** A coverage goal decides how deep to go; daily limits decide how much new material per day; an accuracy check decides when to pause new material.
3. **Explanations come from people, not AI.** No AI-generated notes. Explanations come from open human-written sources and the user's own material (§6). Sentences filled in from game data are allowed only when labelled "from game data".
4. **Your games decide where to dig.** Where you left your prep is the strongest signal for what to study next.
5. **Honest numbers.** Show frequencies as "about 1 in N games", based on enough games to be meaningful.
6. **Test ideas before trusting them.** Scheduling rules that are hypotheses (marked **[H]**) are checked in the learner simulator and later against real review data.

## 3. Decisions log

| # | Decision | Status |
|---|---|---|
| D1 | Open source, AGPL-3.0 | Final |
| D2 | Web first (installable PWA); mobile later through Capacitor | Final |
| D3 | Version 1 is a personal build for the founder to test; public features come later, built solo day by day | Final |
| D4 | ECO named lines are the backbone and the lesson names; each user's own moves are chosen within that framework | Final |
| D5 | No AI-generated explanations | Final |
| D6 | One card per position at your turn, holding a set of accepted moves; scheduled with FSRS | Final (1.1) |
| D7 | Study order = one priority score: reach probability × chance you have forgotten it, raised where your games show you left prep (§5.3) | Final |
| D8 | Order new material by reach probability (breadth-first near the start, deep only where lines are common); each lesson ends at a playable position (§5.3 rule) | Final |
| D9 | Coverage goal "cover every position seen at least 1 in N games", N set by the user | Final |
| D10 | Interference: Math Academy's non-interference (space similar new material apart, mix dissimilar material in a session) plus flag similarities while learning; spacing wins over ordering | Final, details are **[H]** |
| D11 | "My move" choice is a user preference: Practical (default), Engine, Popular, Tricky | Final |
| D12 | Graph measures: reach probability (summed over all paths, so transpositions count) and position similarity. No betweenness | Final |
| D13 | Scheduling runs in the browser, local-first; reviews stored as an append-only, versioned log | Final |
| D14 | Frequency and evaluation data come from Lichess's published CC0 datasets, processed offline with Python + DuckDB; not the live explorer | Final (1.1) |
| D15 | Study comments from Lichess are never republished to other users without the author's consent | Final (legal) |
| D16 | Version 1 has no server: game imports, Wikibooks and cloud evaluations are called directly from the browser | Final (1.1) |

## 4. Knowledge model

### 4.1 The position graph
- **Node = position**, identified by a **position key**: normalised FEN with piece placement, side to move, castling rights and en passant square (only when a capture is actually possible); no move counters. One function in `core` produces keys, and the pipeline uses the same rules (shared test fixtures). Transpositions merge automatically.
- **Edge = move**, with counts per rating band and per time control, results (win/draw/loss) and the engine evaluation of the resulting position.
- **ECO labels:** the 3,865 named lines from `lichess-org/chess-openings` (CC0) are replayed into position keys. Named positions name lessons and give every position a readable name.
- ECO lines stop after a few moves and include both sides' choices, including dubious ones. They name things; they do not choose your moves. Beyond an ECO leaf, continuations come from the frequency data and evaluations.

### 4.2 Your repertoire
- At **your** turn: one card per position, holding a **set of accepted moves** (usually one). Chosen by the "my move" preference (D11), always editable by hand.
- At **the opponent's** turn: every reply whose position stays above the coverage goal, weighted by its frequency.
- **Where a line stops** (founder, 2026-12-05):
  - **Repertoire depth:** no cards after your `repertoireDepth`-th move (default 12, at most 15; user setting).
  - **Advantage stop (practical evaluation):** after your move, the line stops (no opponent replies are followed) when you are likely to win **against players at your rating**, not merely by the engine. Humans at your rating are not perfect, so the decision looks at what they actually play and how those games went. It is a model whose parameters are fitted from data and improve as the bundles grow and as your own games come in (`docs/shaping/spike-practical-evaluation.md`). The line stops when both hold (founder, 2026-12-05, from the spike's findings):
    1. **Expected score at your rating** ≥ `advantageStop` (default 60%; user setting). It blends two estimates of your score from the position after your move. **Prior:** the engine evaluation after each reply people at your rating play, weighted by how often it is played, read through a win curve fitted on games at your rating (at 800–999 an evaluation is worth about 0.6 of what Lichess's curve says); with too few reply games or evaluations, the position's own evaluation through the same curve. With neither, there is no estimate and the line does not stop at advantage. **Games:** your wins plus half your draws in all the games at your rating that reached the position, by any move order (not only through your own moves). Blend = (m × prior + score points) / (m + games), with m fitted from data (60 at 800–999 rapid): with few games the engine leads, with many the games do.
    2. **No covered refutation:** every reply that stays above the coverage goal leaves you at 50% or better through the fitted curve; a covered reply with no evaluation keeps the line going.

    The curve and m are fitted per bundle (rating band and time control) and are refitted as the bundles grow; your own games join as extra games later.
    **Book first:** a line never stops at advantage while the position after your move still has ECO theory after it (the ECO data continues from it). The main line of the opening is covered first; once the book ends, each common reply gets its own sequence until the advantage stop or the depth limit. Theory is matched by position, so any move order into it counts.
    A checkmate you deliver always stops a line, whether or not a fitted curve exists for the bundle. The decision belongs to the position, so every move order that reaches it gets the same answer.
  - **When a line stops,** the app says why, with the numbers ("from game data"), and points to the next variation to train: the next lesson in order, or in the line builder the nearest branch of yours still open.
- **Building by hand:** you can walk the tree from the start, see each move's game statistics and evaluation, and choose your move at each of your positions; the line continues until you stop, the depth is reached or the advantage stop applies. A move chosen this way is an edited accepted move. When a change drops cards you have already learned from the repertoire, the builder asks first and says how many; their review history is kept and returns if the line comes back (founder, 2026-12-06). The same applies when a change of settings (coverage goal, depth, advantage stop) would drop learned cards (1.15), and when you remove a pick, which the Repertoire screen allows (1.16). A learned card whose accepted move you change is shown once with its new move in the next session (assisted, like a lesson step), without resetting its schedule (1.16). When you remove a pick, a learned move that came from its line (an introduced move, never one you chose yourself) gives way where a remaining pick's line plays a different move at that position: the card takes the move of the first remaining pick, keeps its history, and is shown once with it; the drop count is taken after the switch (founder, 2026-12-06) (1.17).

### 4.3 Reach probability
- Your moves count as certain; opponent moves count at their frequency. Multiply along a path and **sum over every path** that reaches the position at the first ply it can be reached (transpositions of the same length get their extra weight; a longer path into a position already reached earlier is ignored, which removes every cycle; rare in openings) (1.16).
- Computed by dynamic programming over the graph up to ply 30. Edges that return to a position already on the current path are ignored (no cycles).
- Example: 1.e4 (100%) … 1…e5 (50%) … 2.Nf3 (100%) … 2…Nc6 (50%) → 25%, about 1 in 4 games.

### 4.4 Data quality rules
- **Minimum sample:** a frequency needs at least `minGames` games behind it (start at 50).
- **Fallback when below `minGames`** (Phase 6, when there are several bands; until then a reply with fewer games is not followed): merge neighbouring rating bands, then use all ratings, then smooth toward the parent position's distribution. A percentage shown from fewer than `minGames` games says so ("few games") and shows its game count (principle 5) (1.16).
- **Separate tables** per time control (bullet, blitz, rapid, classical) and per rating band (200-point bands).
- **Which time control drives reach:** the user's most-played time control by default; user setting to pick another.
- **Your own games** add a personal weight to edges, smoothed the same way.

## 5. Learning model

### 5.1 Cards and grading
- A card is a position at your turn with its set of accepted moves. Progress is shared across repertoires and transpositions. Any accepted move counts as correct. A position counts once toward session size.
- **Only unassisted moves count.** Auto-played or hinted moves do not update the card.
- **Soft fail** (from Chessbook): a sound move that is not accepted shows "OK — but your move here is X", counts as a failure, and is retried later in the session without recording the retry.

**Grade mapping**

| Outcome | FSRS grade |
|---|---|
| Accepted move, unassisted, first try, within 20 s | Good |
| Accepted move after more than 20 s, or after a wrong attempt in the same item | Hard |
| Soft fail, mistake or blunder | Again |
| Retry later in the same session | Not recorded |
| Real game: you played your accepted move | Good |
| Real game: you left your own prep at this card | Again |

**Slip:** after a move that is not accepted, and before the answer is shown, you can say it was a slip (misclick or lapse of attention) and try once more. A correct retry is Hard, a second miss is Again; the entry carries the `slip` flag. A slip does not make later cards in the item Hard (founder, 2026-12-05).

**Move order:** early in a line the order of your moves often does not matter; sometimes it does (tempo, threats). Most trainers mark any other order wrong. Here, when you play a move that is not accepted but sound (within 4% win probability of the engine's best, as everywhere), the drill looks at the opponent's replies at your rating after it:
- **The order does not matter** when, after the most played reply, the move you skipped brings the position back to the line: the position after it is the position after one of your later moves in the same item (or the reply alone already does). Your move is not marked wrong: that reply is auto-played and the drill asks for the move you skipped. Playing it rejoins the line, counts as that card's review (Good or Hard by the usual rules, flag `order`) and the item continues after the later move it rejoined; missing it is Again for that card: "OK — but your move here is X" when the move you played instead is sound, otherwise "Your move here is X". Your cards covered on the way are not graded this time (founder, 2026-12-06).
  Example: line 1.e4 e5 2.Nf3 Nc6 3.Bc4; you play 2.Bc4, the most played reply is 2…Nc6, the drill asks for 3.Nf3, which reaches the line's position after 3.Bc4.
- **The order matters** when it does not: the move is a soft fail ("OK — but your move here is X"). As after any move that is not accepted, you can call it a slip before the answer is shown.

In both cases the drill shows the facts behind it, per reply, from game data: which replies lead back to your line and which leave it, with their shares at your rating and the engine evaluation of both orders (for example "After 2…Nc6 (61% at your level) you are back in your line; after 2…d5 (24%) the game leaves it"). It never writes a reason such as tempo or threats (D5); the numbers show it (founder, 2026-12-05).

The list holds only the replies played at least as often as your coverage goal (the replies that become cards), most played first, then one line "{n} rarer replies (from game data)" when there are others. Each engine number names where it came from: "(from game data)" for the bundle, "(Lichess cloud)" or "(Stockfish)" otherwise, and "(checkmate)" or "(stalemate)" for a finished position outside the bundle, scored by the rules, for example "Engine: +0.2 after 1…e5 (Lichess cloud), +0.3 after 1…c5 (from game data)"; a position with no evaluation anywhere is left out (founder, 2026-12-06).

"Sound" = within 4% win probability of the engine's best (Lichess's win-probability formula).

### 5.2 Scheduling
- **FSRS** via `ts-fsrs` (v6), which supports learning and relearning steps natively. Default steps: learning 1 min, 10 min; relearning 10 min.
- **Target retention** (`requestRetention`): 0.9, user setting.
- **Default FSRS parameters** until the user has a few hundred reviews; then personalise (Phase 8).
- Same-day learning-step repetitions do not count toward the accuracy check.
- **Days are your local days**, starting at 04:00 in your timezone (a late-evening session belongs to the same day as its start). FSRS's day counting uses this day, not UTC. **[H]** to compare in the learner simulator when it exists (founder, 2026-12-05).
- **Due today:** a card past its learning steps is due when its recall probability will be below `requestRetention` by the end of your local day (recall measured in fractional days). **[H]** as above (founder, 2026-12-05). Known issue (whole-branch review, 2026-12-06): a card missed in a lesson quiz graduates with a short stability and is due again in every session that day; the simulator compares this rule with "due only if last reviewed before today, or FSRS due today" at the start of Phase 3.
- The review log is replayed in time order, so entries written out of order (a clock set back, an import, games) never break or reorder the schedule.

### 5.3 Choosing what to study

**Session item.** An item is one line from the starting position. The moves before the first due card are auto-played without credit. The item runs from the shallowest to the deepest due card on that line. Cards on the way that are not due are graded only if you fail them.

**Session order**
1. **Due reviews**, ranked by **priority = reach probability × (1 − recall probability) × boost**, presented in repertoire order.
2. **Compression:** prefer lines that pass through the most due cards. A card counts as due when its recall probability will be below `requestRetention` by the end of your local day (§5.2).
3. **New material**, ranked by reach probability, within the daily limit, subject to the interference rule (§5.4). Lessons are taken whole, in order; the first lesson that does not fit what is left of the daily limit ends the day's new material (smaller lessons further down wait) (founder, 2026-12-06).

**Until the priority score (Phase 3):** when more cards are due than the session size, the session takes the due cards with the highest reach (ties in repertoire order) and presents them in repertoire order (founder, 2026-12-06).

**A card shown with a changed move** (§4.2) is not asked again in the session that shows it: not as a due review and not as a learning step; on other lines it is played for you without credit. Showing it leaves its schedule unchanged, so it stays due and the next session asks it (founder, 2026-12-06) (1.17).

**Boost from your games** = 1 + min(2, 0.5 × smoothed count of times you left prep at that position), with game weights halving every 60 days.

**Limits**
- **Coverage goal (D9):** positions below 1 in N games are never added. Default 1 in 100 for a 1000–1600 player; user setting.
- **Daily new cards:** default 10. **Session size:** default 10 due positions. Both user settings.
- **Accuracy check:** if accuracy over the last 50 graded reviews drops below 85%, no new material until it recovers.

**Where a lesson ends** — whichever comes first (founder, 2026-12-05):
1. after `lessonLength` of your moves in that lesson (default 6; user setting);
2. where the line stops: every opponent reply is below the coverage goal, or the repertoire depth or the advantage stop (§4.2) applies.

A lesson follows the most-reached line; side lines start their own lessons. ECO names label lessons (the deepest name on the lesson's line) but do not end them. A card is labelled by the deepest ECO name up to its own position, before your move, so the drill never hints at the answer (founder, 2026-12-06).

### 5.4 Interference (D10)
Math Academy's approach, as described by Justin Skycak: interference is most likely when similar material is learned **at the same time or one right after the other**; it is reduced by **spacing similar material apart** and **mixing dissimilar material in a session**. Reviews are later mixed across many earlier topics.

- **Similarity score** between lines: length of the shared move sequence, same pawn structure, difference in piece placement. Threshold `similarityThreshold` (to tune).
- **Spacing [H]:** two similar lines are never both new within `interferenceGapDays` (start at 3, from the Underwood & Ekstrand study Skycak cites).
- **Spacing wins over ordering:** take the highest-reach new item that is not blocked. If every candidate is blocked, allow the top one and show the similarity flag.
- **Mixed sessions:** new material in a session comes from dissimilar lines where possible.
- **Flag the similarity while learning:** when a new line resembles a known one, show the difference explicitly ("Same as the Advance Variation until move 6; here the bishop is already on f5, so …c5 comes first").
- **Confusion:** the move you played is an accepted move of a position whose similarity is at or above the threshold. Graded Again like any failure, with a `confusion` flag that triggers the side-by-side explanation.
- **Contrast check [H]** (after version 1): show both positions and ask which move goes with which.

### 5.5 Progress
- **Completion:** share of positions above the coverage goal that have accepted moves.
- **Mastery:** average of each card's interval on a log scale, capped at 100 days.
- Always show the **due count** next to mastery.

## 6. Explanations

No AI-written notes (D5). Sources, in order:

| Source | How it is used | Licence / rules |
|---|---|---|
| **Wikibooks "Chess Opening Theory"** (2,680 pages, 2,670 of them one per move order, 2,667 positions; counted 2026-12-06) | Main public explanation source, mapped to positions | CC BY-SA 4.0 |
| **The user's own Lichess studies and PGNs** | Imported privately; comments shown only to that user, matched to positions | Fetched by the user's browser; never republished |
| **Chessbook PGN exports** | Imported privately as a starting repertoire, with any comments | User uploads their own file; never shared |
| **Studies whose authors opt in** (Phase 5) | Shown publicly with credit | Author's explicit consent: a licence line in the study (e.g. CC BY-SA 4.0), accepted only from a list in the repository the founder approves |
| **Lichess broadcast annotations** (later) | Public, credited | CC BY-SA; confirm the annotations are covered |
| **Community comments, pins and votes** (later, public version) | Public | Our own terms; needs moderation |

**Wikibooks rules**
- Replay each page title (a move order) into a position key; strip `+` and `#` before parsing (titles are inconsistent); merge pages that reach the same position.
- Skip stub pages shorter than 300 bytes of wikitext (the page length the MediaWiki API reports).
- Under every excerpt show: page title, link to the page, link to its history (authors), "CC BY-SA 4.0".
- Call the MediaWiki API from the browser with `origin=*` and an `Api-User-Agent` header; one request at a time; cache pages in IndexedDB.

**Display rules**
- In the drill (founder, 2026-12-06): a lesson shows the page of the position after the move it teaches (learning 1…c5 shows the Sicilian page). A review shows nothing before you answer (the drill never hints at the answer); after a miss it shows, once the item has ended, the page for your move and then, shorter, the page for the move you played. Excerpts are short: the first sentences of the page (about 300 characters), then "Read more on Wikibooks"; the credit says the text is shortened.
- Comments are stored by position, so they appear whichever move order reaches it.
- Pinned comments first, then the source order above.
- When a position has no explanation, say so, link the nearest explained position, and show model data labelled **"from game data"** (e.g. "Next move at your level: …c5 in 46% of games"). No invented prose.

## 7. Using your games
- **Lichess:** public game export by username, called from the browser. **Chess.com:** public API by username, called from the browser only when the user asks; store only derived data (deviations, lines faced), not the games.
- For each game, find where the game left your repertoire and who left it:
  - **You left your prep:** graded Again on that card (§5.1) and counts toward the boost.
  - **Opponent played a reply above the coverage goal that you have not prepared:** a gap; goes to the new-material queue.
  - **Opponent reply below the coverage goal:** ignored unless it happens 2 or more times.
- **Openings report** screen: lines you face most, where you leave prep, where you lose evaluation.

## 8. "My move" preference (D11)

| Setting | Rule |
|---|---|
| **Practical** (default) | Most played move at your rating among moves within 4% win probability of the engine's best |
| **Engine** | Engine's top move |
| **Popular** | Most played move at your rating |
| **Tricky** | Sound moves with a high score at your rating (favours traps) |

Every suggestion shows a short reason ("Played by 41% at 1600, engine +0.2").

## 9. Data pipeline
- **Sources** (both CC0, on Hugging Face): `Lichess/standard-chess-games` (games with ratings and time control) and `Lichess/chess-position-evaluations` (engine evaluations by FEN). Broadcast games (CC BY-SA) are not used for frequencies.
- **Tool:** Python + **DuckDB** querying the Parquet files directly: filter by month, rating band and time control; sample 1–2 million games per build; replay the first ~25 moves with `python-chess`.
- **Scope:** keep only positions that are reached from the ECO tree within a few moves past each ECO line's end.
- **Evaluations:** join positions to the evaluations dataset by position key. Gaps: Lichess cloud evaluation API from the browser, then Stockfish WASM on demand.
- **Output (the bundle):** one compressed SQLite file (read in the browser with `sql.js`) per rating band and time control, **at most 5 MB compressed**, with a schema version. The app loads only the bands the user picked; the PWA caches them for offline use.
- **Refresh:** manual rebuild in version 1; monthly later.
- **Later option at scale:** Rust (`pgn-reader`) or self-hosted `lila-openingexplorer`.
- **Checks:** golden tests for position keys, transposition merging and the bundle schema.

## 10. Architecture

| Layer | Choice |
|---|---|
| Repository | pnpm workspaces (add Turborepo only if builds get slow) |
| `packages/core` | TypeScript, no UI: `chessops` (rules, PGN with comments), `ts-fsrs`, position keys, graph, scheduler, grading. Deterministic; takes the clock as input |
| `packages/sim` | Learner simulator: simulated learners (FSRS as "true" memory) to compare scheduling rules |
| `apps/web` | React + Vite, PWA (works offline after one visit; a new version is offered with "New version — Reload", never switched under an open page), Tailwind, `chessground` board, `sql.js` for the bundle, Stockfish WASM on demand |
| `tools/pipeline` | Python + DuckDB (§9) |
| Storage (version 1) | IndexedDB through **Dexie**. Stores: `reviewLog`, `repertoire` (accepted moves per position), `picks` (the ECO lines you chose), `explanations`, `settings`. No card store: card state is rebuilt from the log. `imports` is added with game import (§7) through a later database version (founder, 2026-12-06) |
| Review log | Append-only. Each entry: `{ v, ts, cardKey, move, grade, assisted, flags, source }` where `source` is drill or game. Card state is always rebuilt by replaying the log. `v` is the log format version, with written migrations |
| Backup | Export/import of the review log, picks, repertoire and settings as one file (not the explanations cache). The app asks the browser to keep its storage (`navigator.storage.persist`) and shows the date of the last export on Home (1.16) |
| External calls from the browser | Lichess (games, cloud evaluations), Chess.com (games), Wikibooks (MediaWiki API with `origin=*`). All allow cross-origin requests; one request at a time per service |
| Later backend | Hono on Cloudflare Workers + Neon Postgres + Drizzle; sync = upload of the review log; Better Auth with Lichess OAuth (prototype first) |
| Hosting | GitHub Pages until the public version; then Cloudflare Pages for the app and the data bundles |

## 11. Legal and licensing
- Project licence **AGPL-3.0**. GPL-3.0 libraries (chessground, chessops, Stockfish) are compatible. Ship Stockfish's licence and source link.
- Listudy code (AGPL-3.0) may be reused; keep its copyright notices.
- ECO dataset, Lichess games and evaluations datasets: CC0 (credit anyway). Wikibooks: CC BY-SA 4.0 (credit, link, share-alike for derived text).
- Lichess API: one request at a time; wait a full minute after a 429 response.
- Chess.com API: sequential requests; fetch on demand; store only derived data; recheck terms before the public version.
- Never republish Lichess study comments without author consent (D15).

## 12. Version 1 scope

### Milestone 0 — usable every day
- Pick an opening by its ECO name; your moves are filled in from a small bundle checked into the repository (one sampled month, one rating band, one time control), editable by hand.
- Build your lines step by step: walk the tree, see each move's game statistics and evaluation, choose your move, until you stop, reach the depth or reach an advantage (§4.2).
- Drill screen: FSRS with learning steps, soft fails, grade mapping, credit only for unassisted moves.
- Coverage goal and daily new-card limit, with the reason shown for every new item.
- Wikibooks excerpts fetched live, with credit.
- Local storage with log export. No game import yet.

### Rest of version 1
- Onboarding: Lichess and/or Chess.com username → import recent games → show what you play and what you face → pick openings (1 White, 1–2 Black).
- Full bundles per rating band and time control; "my move" preference.
- Priority score, compression, accuracy check (session items moved to Phase 2, shaping Q4).
- Private import of Lichess studies, PGNs and Chessbook exports.
- Openings report and the boost from your games.
- Interference: similarity score, spacing, similarity flag, confusion flag.

### Out (later)
- Accounts, sync, backend.
- Community comments, votes, others' pins, moderation; author opt-in; broadcast annotations.
- Contrast checks (after the simulator shows they are worth it).
- Mobile app, model games, training games against a bot.

## 13. Roadmap

| Phase | Outcome |
|---|---|
| 0. Foundations | Repository, licence, `core` skeleton with tests, position keys, ECO tree loaded |
| 1. Small bundle | First small bundle from the pipeline (one month, one band, one time control) |
| 2. Drill | Repertoire from ECO + bundle; drill screen; grades; learning steps; Wikibooks excerpts → **Milestone 0: daily use starts** |
| 3. Queue | Learner simulator first: compare the "due today" rule (§5.2); priority score, compression, limits, accuracy check, reasons shown (session items are in Phase 2); progress (§5.5); lines from game data in the drill: common mistake, good alternative, when, their mistake (spike-explanation-sources, ES-Q1/Q2) |
| 4. Your games | Lichess/Chess.com import, deviations, openings report, boost |
| 5. Explanations | Private study/PGN/Chessbook import; Wikibooks mapping improvements; studies whose authors opt in (licence line + approved list) |
| 6. Full data | Bundles for all rating bands and time controls; "my move" preference |
| 7. Interference | Similarity score, spacing, flags; simulator comparisons |
| 8. Tuning | Founder's review logs used to tune defaults |
| 9. Public | Backend, accounts, sync, community features, author opt-in |

## 14. How we work
- **Solo, day by day**, with Claude Code. Each piece of work starts from this document.
- **Shape before building:** `/shaping` for each phase, `/breadboarding` to map screens and logic, `writing-plans` to turn a phase into steps.
- **Test first in `core`:** `/tdd` for the scheduler, graph and grading, plus property-based tests (fast-check) for invariants: replaying the log always gives the same state; normalising a position key twice changes nothing; reach probabilities are consistent across transpositions.
- **Simulate before changing scheduling rules:** any change to §5 needs a simulator comparison.
- **End-to-end:** one Playwright smoke test of a full drill, added at Milestone 0.
- **Prove it works before calling it done** (`verification-before-completion`); debug from the root cause (`systematic-debugging`).
- **Small changes:** one feature per branch, short pull requests. Keep CLAUDE.md in step with this document.

## 15. Open questions
1. Default coverage goal and new-card limit per rating — tune with the simulator and the founder's use.
2. Similarity formula, `similarityThreshold` and `interferenceGapDays`.
3. Bundle size per rating band in practice; whether 5 MB holds.
4. How many Wikibooks pages map cleanly once titles are replayed.
5. Whether 20 s is the right threshold for a Hard grade.

## 16. References
- Listudy source: https://github.com/ArneVogel/listudy
- ECO dataset: https://github.com/lichess-org/chess-openings
- Lichess games dataset: https://huggingface.co/datasets/Lichess/standard-chess-games
- Lichess evaluations dataset: https://huggingface.co/datasets/Lichess/chess-position-evaluations
- Lichess API: https://lichess.org/api
- Chessbook wiki: https://wiki.chessbook.com/
- Wikibooks Chess Opening Theory: https://en.wikibooks.org/wiki/Chess_Opening_Theory
- MediaWiki cross-site requests: https://www.mediawiki.org/wiki/API:Cross-site_requests
- ts-fsrs: https://github.com/open-spaced-repetition/ts-fsrs
- Skycak, FIRe: https://justinmath.com/individualized-spaced-repetition-in-hierarchical-knowledge-structures/
- Skycak, non-interference: https://www.justinmath.com/cognitive-science-of-learning-minimizing-associative-interference/
- Chess.com published-data API: https://www.chess.com/news/view/published-data-api
