# Explanation sources spike: tables

Findings and answers are in `spike-explanation-sources.md`. This file holds the numbers.

- ES-Q1: tables Q1.1–Q1.9
- ES-Q2: templates T1–T4, table Q2.1 (10 sample lines)
- ES-Q3: tables Q3.1–Q3.3
- ES-Q4: tables Q4.1–Q4.3
- ES-Q5–Q7: tables Q5.1, Q6.1, Q7.1
- Requests to outside sites: table R.1

## Run

| item | value |
|---|---|
| date | 2026-12-06 |
| bundle | `data/bundles/2025-09-800-rapid.sqlite.gz` (2025-09, rapid, band 800-1000, 1,271,577 games, 72,332 positions, 71,821 with an evaluation) |
| repertoires | picks `e4` (White), `d4` (White), `e4 c5` (Black), one pick each, no accepted entries |
| settings | coverage 1 in 100, minGames 50, depth 12, advantage stop 60%, lesson length 6 (plan's Global Constraints) |
| code (ES-Q1, ES-Q2) | `packages/core/scripts/research/explanation-lines.ts` (imports core; `pnpm --filter @opening-trainer/core exec tsx scripts/research/explanation-lines.ts OUT.json`) |
| code (ES-Q3) | `tools/pipeline/research/wikipedia_names.py` |
| code (ES-Q4) | `tools/pipeline/research/book_coverage.py` |
| win% | Lichess formula as core's `winPercent` (cp clamped to ±1000; mate 100/0) |
| score | wins + half the draws of the side that played the move, over the move's games in the bundle |

## Definitions (ES-Q1)

All four read only bundle numbers at one card (a position at your turn in the repertoire). "Best" is the highest win% for the side to move among the position's moves whose resulting position has an evaluation (bundle, or checkmate/stalemate).

| line | rule | parameters tried | chosen |
|---|---|---|---|
| **Your common mistake** | a move other than your accepted ones, with: share of the position's games ≥ X; win% ≥ Y points below the best; ≥ G games behind the move; score < Z; the position's moves have ≥ minGames games | X 2/5/10%; Y 5/10/15 (Lichess's inaccuracy/mistake/blunder sizes, see below); Z none/45%/40%; G 50; optional: score below your move's by more than two standard errors | X 5%, Y 10, Z < 45%, G 50 |
| **Their common mistake** | the opponent reply that led to the card, judged by the same rule from the opponent's side | as above | same as yours (optional line; see Q1.5) |
| **Good alternative** | a move other than your accepted ones, with: sound (win% within 4 of the best, §5.1); share ≥ X; ≥ G games behind it and behind your move; score ≥ your move's (or above it by more than two standard errors); not at a move set by your pick | X 5/10/20%; score: none, ≥ yours − 2, ≥ yours, above yours by > 2 SE | X 10%, G 50, above yours by > 2 SE |
| **When** | after your move: the replies that are cards (reach ≥ 1/coverage, `coveredReplies`), most played first, each with your next move; no line after a card whose move stops the line | ≥ 1 / ≥ 2 covered replies; second reply ≥ 20%; next moves differ; ≥ 2 replies of ≥ 10% with different next moves | ≥ 2 covered replies of ≥ 10% each, with different next moves of yours |

Lichess's judgement sizes, from its source: `winningChanceJudgements` in `lila/modules/tree/src/main/Advice.scala` is 0.3 Blunder, 0.2 Mistake, 0.1 Inaccuracy on the winning-chances scale [−1, 1] of `scalachess` `WinPercent.winningChances` (same k = 0.00368208). win% = 50 + 50 × chances, so these are **15, 10 and 5 win% points**. Y = 10 is the size Lichess calls a mistake.

## Templates (ES-Q2)

Fixed text; `{…}` filled in by code. Moves in SAN with their move number; `{band}` from `bandLabel` ("rapid, 800–999"); shares and scores via `percent`; evaluations via `formatEval` (White's view). No "because", no reasons. Every line ends "(from game data)".

| id | line | template |
|---|---|---|
| T1 | Your common mistake | `{move} is played here in {share} of games at {band}: engine {eval}, score {score} over {games} games. Your move {yours}: engine {yourEval}, score {yourScore} (from game data).` |
| T2 | Good alternative | `Also within 4% of the engine's best here: {move}, engine {eval}, played in {share} of games at {band}, score {score}. Your move {yours}: engine {yourEval}, played in {yourShare}, score {yourScore} (from game data).` |
| T3 | Their common mistake | `{reply} is played here in {share} of games at {band}: engine {eval} after it; your side scored {yourScore} over {games} games (from game data).` |
| T4 | When | `After {yours} at {band}: {reply1} in {share1} of games, then your {next1}; {reply2} in {share2} of games, then your {next2}[; … every reply of ≥ 10%][; {n} more replies you have cards for][; {k} rarer replies] (from game data).` |

## Q1.1 Repertoires at the defaults
| repertoire | cards | lessons | cards with depth stop | cards with advantage stop | distinct lesson names |
|---|---|---|---|---|---|
| White 1.e4 | 65 | 34 | 0 | 8 | 27 |
| White 1.d4 | 59 | 34 | 0 | 2 | 15 |
| Black 1.e4 c5 | 46 | 24 | 0 | 2 | 9 |

## Q1.2 Games behind the cards (minGames = 50)
| repertoire | cards | position ≥ 50 games | accepted move ≥ 50 games | cards with ≥ 1 other move ≥ 50 games | cards with ≥ 2 covered replies after the move | median games at the card |
|---|---|---|---|---|---|---|
| White 1.e4 | 65 | 64 | 64 | 61 | 14 | 3231 |
| White 1.d4 | 59 | 58 | 56 | 49 | 15 | 1204 |
| Black 1.e4 c5 | 46 | 38 | 30 | 25 | 9 | 290 |

## Q1.3 Your common mistake: cards with ≥ 1 line (G = 50 games behind the move)
| X share | Y win drop | Z score | White 1.e4 | White 1.d4 | Black 1.e4 c5 |
|---|---|---|---|---|---|
| 2% | 5 | none | 45 (69.2%) | 21 (35.6%) | 7 (15.2%) |
| 2% | 5 | < 45% | 21 (32.3%) | 11 (18.6%) | 5 (10.9%) |
| 2% | 5 | < 40% | 9 (13.8%) | 6 (10.2%) | 3 (6.5%) |
| 2% | 10 | none | 21 (32.3%) | 9 (15.3%) | 4 (8.7%) |
| 2% | 10 | < 45% | 10 (15.4%) | 5 (8.5%) | 3 (6.5%) |
| 2% | 10 | < 40% | 6 (9.2%) | 4 (6.8%) | 1 (2.2%) |
| 2% | 15 | none | 13 (20.0%) | 3 (5.1%) | 0 (0.0%) |
| 2% | 15 | < 45% | 8 (12.3%) | 2 (3.4%) | 0 (0.0%) |
| 2% | 15 | < 40% | 6 (9.2%) | 2 (3.4%) | 0 (0.0%) |
| 5% | 5 | none | 28 (43.1%) | 12 (20.3%) | 5 (10.9%) |
| 5% | 5 | < 45% | 10 (15.4%) | 5 (8.5%) | 4 (8.7%) |
| 5% | 5 | < 40% | 5 (7.7%) | 2 (3.4%) | 2 (4.3%) |
| 5% | 10 | none | 15 (23.1%) | 5 (8.5%) | 4 (8.7%) |
| 5% | 10 | < 45% | 8 (12.3%) | 3 (5.1%) | 3 (6.5%) |
| 5% | 10 | < 40% | 5 (7.7%) | 2 (3.4%) | 1 (2.2%) |
| 5% | 15 | none | 9 (13.8%) | 3 (5.1%) | 0 (0.0%) |
| 5% | 15 | < 45% | 7 (10.8%) | 2 (3.4%) | 0 (0.0%) |
| 5% | 15 | < 40% | 5 (7.7%) | 2 (3.4%) | 0 (0.0%) |
| 10% | 5 | none | 22 (33.8%) | 9 (15.3%) | 5 (10.9%) |
| 10% | 5 | < 45% | 7 (10.8%) | 4 (6.8%) | 4 (8.7%) |
| 10% | 5 | < 40% | 2 (3.1%) | 2 (3.4%) | 1 (2.2%) |
| 10% | 10 | none | 10 (15.4%) | 4 (6.8%) | 3 (6.5%) |
| 10% | 10 | < 45% | 5 (7.7%) | 3 (5.1%) | 2 (4.3%) |
| 10% | 10 | < 40% | 2 (3.1%) | 2 (3.4%) | 1 (2.2%) |
| 10% | 15 | none | 5 (7.7%) | 2 (3.4%) | 0 (0.0%) |
| 10% | 15 | < 45% | 3 (4.6%) | 2 (3.4%) | 0 (0.0%) |
| 10% | 15 | < 40% | 1 (1.5%) | 2 (3.4%) | 0 (0.0%) |

## Q1.4 Your common mistake, also below your move's score by more than two standard errors (G = 50; Z: none / < 45%)
| X share | Y win drop | White 1.e4: sig / sig and < 45% | White 1.d4: sig / sig and < 45% | Black 1.e4 c5: sig / sig and < 45% |
|---|---|---|---|---|
| 2% | 5 | 26 (40.0%) / 16 | 10 (16.9%) / 8 | 4 (8.7%) / 3 |
| 2% | 10 | 13 (20.0%) / 10 | 7 (11.9%) / 5 | 2 (4.3%) / 1 |
| 2% | 15 | 8 (12.3%) / 8 | 2 (3.4%) / 2 | 0 (0.0%) / 0 |
| 5% | 5 | 15 (23.1%) / 9 | 5 (8.5%) / 3 | 3 (6.5%) / 2 |
| 5% | 10 | 10 (15.4%) / 8 | 4 (6.8%) / 3 | 2 (4.3%) / 1 |
| 5% | 15 | 7 (10.8%) / 7 | 2 (3.4%) / 2 | 0 (0.0%) / 0 |
| 10% | 5 | 11 (16.9%) / 6 | 4 (6.8%) / 3 | 3 (6.5%) / 2 |
| 10% | 10 | 5 (7.7%) / 5 | 3 (5.1%) / 3 | 1 (2.2%) / 0 |
| 10% | 15 | 3 (4.6%) / 3 | 2 (3.4%) / 2 | 0 (0.0%) / 0 |

## Q1.5 Their common mistake (the reply that led to the card): cards with a line (G = 50)
| X share | Y win drop | Z their score | White 1.e4 | White 1.d4 | Black 1.e4 c5 |
|---|---|---|---|---|---|
| 2% | 5 | none | 13 (20.0%) | 7 (11.9%) | 3 (6.5%) |
| 2% | 5 | < 45% | 10 (15.4%) | 6 (10.2%) | 3 (6.5%) |
| 2% | 5 | < 40% | 5 (7.7%) | 1 (1.7%) | 2 (4.3%) |
| 2% | 10 | none | 7 (10.8%) | 0 (0.0%) | 0 (0.0%) |
| 2% | 10 | < 45% | 6 (9.2%) | 0 (0.0%) | 0 (0.0%) |
| 2% | 10 | < 40% | 3 (4.6%) | 0 (0.0%) | 0 (0.0%) |
| 2% | 15 | none | 1 (1.5%) | 0 (0.0%) | 0 (0.0%) |
| 2% | 15 | < 45% | 1 (1.5%) | 0 (0.0%) | 0 (0.0%) |
| 2% | 15 | < 40% | 1 (1.5%) | 0 (0.0%) | 0 (0.0%) |
| 5% | 5 | none | 9 (13.8%) | 5 (8.5%) | 2 (4.3%) |
| 5% | 5 | < 45% | 7 (10.8%) | 4 (6.8%) | 2 (4.3%) |
| 5% | 5 | < 40% | 4 (6.2%) | 0 (0.0%) | 2 (4.3%) |
| 5% | 10 | none | 5 (7.7%) | 0 (0.0%) | 0 (0.0%) |
| 5% | 10 | < 45% | 4 (6.2%) | 0 (0.0%) | 0 (0.0%) |
| 5% | 10 | < 40% | 2 (3.1%) | 0 (0.0%) | 0 (0.0%) |
| 5% | 15 | none | 1 (1.5%) | 0 (0.0%) | 0 (0.0%) |
| 5% | 15 | < 45% | 1 (1.5%) | 0 (0.0%) | 0 (0.0%) |
| 5% | 15 | < 40% | 1 (1.5%) | 0 (0.0%) | 0 (0.0%) |
| 10% | 5 | none | 8 (12.3%) | 4 (6.8%) | 2 (4.3%) |
| 10% | 5 | < 45% | 6 (9.2%) | 3 (5.1%) | 2 (4.3%) |
| 10% | 5 | < 40% | 4 (6.2%) | 0 (0.0%) | 2 (4.3%) |
| 10% | 10 | none | 4 (6.2%) | 0 (0.0%) | 0 (0.0%) |
| 10% | 10 | < 45% | 3 (4.6%) | 0 (0.0%) | 0 (0.0%) |
| 10% | 10 | < 40% | 2 (3.1%) | 0 (0.0%) | 0 (0.0%) |
| 10% | 15 | none | 1 (1.5%) | 0 (0.0%) | 0 (0.0%) |
| 10% | 15 | < 45% | 1 (1.5%) | 0 (0.0%) | 0 (0.0%) |
| 10% | 15 | < 40% | 1 (1.5%) | 0 (0.0%) | 0 (0.0%) |

## Q1.6 Good alternative: cards with ≥ 1 line (sound: within 4 win% of the best; G = 50; not at a picked move)
| X share | score | White 1.e4 | White 1.d4 | Black 1.e4 c5 |
|---|---|---|---|---|
| 5% | none | 48 (73.8%) | 45 (76.3%) | 19 (41.3%) |
| 5% | ≥ yours − 2 | 39 (60.0%) | 40 (67.8%) | 15 (32.6%) |
| 5% | ≥ yours | 32 (49.2%) | 33 (55.9%) | 14 (30.4%) |
| 5% | above yours by > 2 SE | 10 (15.4%) | 3 (5.1%) | 0 (0.0%) |
| 10% | none | 45 (69.2%) | 41 (69.5%) | 19 (41.3%) |
| 10% | ≥ yours − 2 | 35 (53.8%) | 33 (55.9%) | 15 (32.6%) |
| 10% | ≥ yours | 27 (41.5%) | 24 (40.7%) | 14 (30.4%) |
| 10% | above yours by > 2 SE | 8 (12.3%) | 3 (5.1%) | 0 (0.0%) |
| 20% | none | 31 (47.7%) | 22 (37.3%) | 9 (19.6%) |
| 20% | ≥ yours − 2 | 22 (33.8%) | 14 (23.7%) | 4 (8.7%) |
| 20% | ≥ yours | 18 (27.7%) | 9 (15.3%) | 4 (8.7%) |
| 20% | above yours by > 2 SE | 3 (4.6%) | 0 (0.0%) | 0 (0.0%) |

## Q1.7 When (covered replies after your move, with your next move): cards with a line
| rule | White 1.e4 | White 1.d4 | Black 1.e4 c5 |
|---|---|---|---|
| ≥ 1 covered reply | 32 (49.2%) | 27 (45.8%) | 22 (47.8%) |
| ≥ 2 covered replies | 14 (21.5%) | 15 (25.4%) | 9 (19.6%) |
| ≥ 2, second reply ≥ 20% | 6 (9.2%) | 9 (15.3%) | 8 (17.4%) |
| ≥ 2, your next moves differ | 11 (16.9%) | 10 (16.9%) | 6 (13.0%) |
| ≥ 2 replies of ≥ 10% with different next moves | 11 (16.9%) | 7 (11.9%) | 6 (13.0%) |

## Q1.8 Chosen thresholds: cards with each line, and with any line
| repertoire | cards | your mistake | their mistake | alternative | when | any |
|---|---|---|---|---|---|---|
| White 1.e4 | 65 | 8 (12.3%) | 4 (6.2%) | 8 (12.3%) | 11 (16.9%) | 26 (40.0%) |
| White 1.d4 | 59 | 3 (5.1%) | 0 (0.0%) | 3 (5.1%) | 7 (11.9%) | 12 (20.3%) |
| Black 1.e4 c5 | 46 | 3 (6.5%) | 0 (0.0%) | 0 (0.0%) | 6 (13.0%) | 9 (19.6%) |

## Q1.9 Chosen mistake rule: lines per card and games behind them
| repertoire | mistake lines | cards with > 1 | fewest games | median games | mean score |
|---|---|---|---|---|---|
| White 1.e4 | 9 | 1 | 59 | 446 | 37% |
| White 1.d4 | 3 | 0 | 79 | 170 | 32% |
| Black 1.e4 c5 | 3 | 0 | 51 | 77 | 40% |

## Q2.1 Sample lines (filled in by code from the bundle)
1. Your mistake · White 1.e4 · card "Italian Game: Giuoco Piano" after 1.e4 1…e5 2.Nf3 2…Nc6 3.Bc4 3…Bc5
  4.Ng5 is played here in 9% of games at rapid, 800–999: engine −4.6, score 40% over 1557 games. Your move 4.O-O: engine +0.1, score 46% (from game data).
2. Your mistake · White 1.d4 · card "Queen's Pawn Game: Accelerated London System" after 1.d4 1…d5 2.Bf4 2…Nc6 3.e3 3…Bf5 4.Nf3 4…Nb4
  5.c3 is played here in 27% of games at rapid, 800–999: engine −3.2, score 30% over 79 games. Your move 5.Bd3: engine +0.2, score 61% (from game data).
3. Your mistake · Black 1.e4 c5 · card "Sicilian Defense: Smith-Morra Gambit" after 1.e4 1…c5 2.d4
  2…Nc6 is played here in 6% of games at rapid, 800–999: engine +1.2, score 41% over 199 games. Your move 2…cxd4: engine 0.0, score 54% (from game data).
4. Alternative · White 1.e4 · card "King's Knight Opening: Normal Variation" after 1.e4 1…e5 2.Nf3 2…Nc6
  Also within 4% of the engine's best here: 3.d4, engine +0.1, played in 12% of games at rapid, 800–999, score 53%. Your move 3.Bc4: engine +0.1, played in 41%, score 50% (from game data).
5. Alternative · White 1.d4 · card "Horwitz Defense" after 1.d4 1…e6
  Also within 4% of the engine's best here: 2.Bf4, engine +0.1, played in 18% of games at rapid, 800–999, score 55%. Your move 2.e4: engine +0.3, played in 27%, score 52% (from game data).
6. Their mistake · White 1.e4 · card "King's Pawn Game: Busch-Gass Gambit" after 1.e4 1…e5 2.Nf3 2…Bc5
  2…Bc5 is played here in 6% of games at rapid, 800–999: engine +1.8 after it; your side scored 58% over 13766 games (from game data).
7. Their mistake · White 1.e4 · card "Italian Game: Two Knights Defense, Fried Liver Attack" after 1.e4 1…e5 2.Nf3 2…Nc6 3.Bc4 3…Nf6 4.Ng5 4…d5 5.exd5 5…Nxd5 6.Nxf7 6…Kxf7 7.Qf3+ 7…Ke8
  7…Ke8 is played here in 53% of games at rapid, 800–999: engine +2.2 after it; your side scored 84% over 461 games (from game data).
8. When · White 1.e4 · card "Starting position" after (start)
  After 1.e4 at rapid, 800–999: 1…e5 in 66% of games, then your 2.Nf3; 1…d5 in 10% of games, then your 2.exd5; 7 more replies you have cards for; 11 rarer replies (from game data).
9. When · White 1.d4 · card "Horwitz Defense" after 1.d4 1…e6
  After 2.e4 at rapid, 800–999: 2…d5 in 45% of games, then your 3.e5; 2…Qh4 in 12% of games, then your 3.Nc3; 26 rarer replies (from game data).
10. When · Black 1.e4 c5 · card "King's Pawn Game" after 1.e4
  After 1…c5 at rapid, 800–999: 2.Nf3 in 31% of games, then your 2…Nc6; 2.Bc4 in 21% of games, then your 2…Nc6; 2.Nc3 in 12% of games, then your 2…Nc6; 2.d4 in 11% of games, then your 2…cxd4; 6 more replies you have cards for; 17 rarer replies (from game data).

## Q3.1 Lesson names and Wikipedia articles

Lesson names: the distinct `Lesson.name` values of the three repertoires (48 names; Modern Defense, Pirc Defense and Sicilian Defense: Old Sicilian are in two). Titles only; no article text was kept. "Lead chars": length of `prop=extracts&exintro&explaintext`. "Lead holds the ECO line": the lead's SAN moves contain the ECO line's moves (shortest line with that name) as one run.

| lesson name (ECO) | repertoires | candidate rule: own article | lead chars | lead holds the ECO line | counted | family article | family lead chars |
|---|---|---|---|---|---|---|---|
| Alekhine Defense | e4 | Alekhine's Defence | 483 | yes | yes | Alekhine's Defence | 483 |
| Benoni Defense: Old Benoni | d4 | — | — | — | no | Benoni Defense | 1381 |
| Caro-Kann Defense: Advance Variation | d4 | — | — | — | no | Caro–Kann Defence | 1317 |
| Caro-Kann Defense: Advance Variation, Short Variation | e4 | — | — | — | no | Caro–Kann Defence | 1317 |
| Dutch Defense | d4 | Dutch Defence | 1058 | yes | yes | Dutch Defence | 1058 |
| Elephant Gambit | e4 | Elephant Gambit | 367 | yes | yes | Elephant Gambit | 367 |
| English Defense | d4 | English Defence | 85 | no | no | English Defence | 85 |
| Englund Gambit | d4 | Englund Gambit | 2192 | yes | yes | Englund Gambit | 2192 |
| Englund Gambit: Soller Gambit | d4 | — | — | — | no | Englund Gambit | 2192 |
| Four Knights Game: Italian Variation | e4 | — | — | — | no | Four Knights Game | 1314 |
| French Defense: Advance Variation | d4 | — | — | — | no | French Defence | 548 |
| French Defense: Exchange Variation | e4 | Exchange variation | 341 | no | no | French Defence | 548 |
| French Defense: Normal Variation | d4 | — | — | — | no | French Defence | 548 |
| Indian Defense: Accelerated London System | d4 | — | — | — | no | Indian Defence | 2364 |
| Italian Game | e4 | Italian Game | 653 | yes | yes | Italian Game | 653 |
| Italian Game: Anti-Fried Liver Defense | e4 | — | — | — | no | Italian Game | 653 |
| Italian Game: Blackburne-Kostić Gambit | e4 | — | — | — | no | Italian Game | 653 |
| Italian Game: Giuoco Pianissimo | e4 | — | — | — | no | Italian Game | 653 |
| Italian Game: Giuoco Piano | e4 | Giuoco Piano | 620 | yes | yes | Italian Game | 653 |
| Italian Game: Paris Defense | e4 | Semi-Italian Opening | 762 | yes | yes | Italian Game | 653 |
| Italian Game: Two Knights Defense, Fried Liver Attack | e4 | Fried Liver Attack | 641 | yes | yes | Italian Game | 653 |
| Italian Game: Two Knights Defense, Knight Attack | e4 | — | — | — | no | Italian Game | 653 |
| Italian Game: Two Knights Defense, Polerio Defense, Bishop Check Line | e4 | — | — | — | no | Italian Game | 653 |
| Italian Game: Two Knights Defense, Traxler Counterattack, Bishop Sacrifice Line | e4 | — | — | — | no | Italian Game | 653 |
| King's Pawn Game: Busch-Gass Gambit | e4 | — | — | — | no | King's Pawn Game | 159 |
| King's Pawn Game: Damiano Defense | e4 | Damiano Defence | 521 | yes | yes | King's Pawn Game | 159 |
| King's Pawn Game: McConnell Defense | e4 | Greco Defence | 233 | yes | yes | King's Pawn Game | 159 |
| London System | d4 | London System | 2028 | no | no | London System | 2028 |
| Mikenas Defense | d4 | Bogoljubov–Mikenas Defense | 300 | yes | yes | Bogoljubov–Mikenas Defense | 300 |
| Modern Defense | e4, d4 | Modern Defense | 976 | yes | yes | Modern Defense | 976 |
| Nimzowitsch Defense: Declined Variation | e4 | — | — | — | no | Nimzowitsch Defence | 1141 |
| Petrov's Defense: Three Knights Game | e4 | Three Knights Game | 317 | no | no | Petrov's Defence | 971 |
| Philidor Defense | e4 | Philidor Defence | 1131 | yes | yes | Philidor Defence | 1131 |
| Pirc Defense | e4, d4 | Pirc Defence | 1331 | yes | yes | Pirc Defence | 1331 |
| Queen's Pawn Game: Accelerated London System | d4 | — | — | — | no | Queen's Pawn Game | 159 |
| Queen's Pawn Game: Chigorin Variation | d4 | — | — | — | no | Queen's Pawn Game | 159 |
| Scandinavian Defense: Main Line | e4 | — | — | — | no | Scandinavian Defense | 749 |
| Scandinavian Defense: Mieses-Kotrč Variation | e4 | — | — | — | no | Scandinavian Defense | 749 |
| Scandinavian Defense: Valencian Variation | e4 | — | — | — | no | Scandinavian Defense | 749 |
| Sicilian Defense | c5 | Sicilian Defence | 629 | yes | yes | Sicilian Defence | 629 |
| Sicilian Defense: Alapin Variation | c5 | Sicilian Defence, Alapin Variation | 1251 | yes | yes | Sicilian Defence | 629 |
| Sicilian Defense: Bowdler Attack | c5 | — | — | — | no | Sicilian Defence | 629 |
| Sicilian Defense: Closed, Traditional | c5 | — | — | — | no | Sicilian Defence | 629 |
| Sicilian Defense: Löwenthal Variation | c5 | — | — | — | no | Sicilian Defence | 629 |
| Sicilian Defense: Nyezhmetdinov-Rossolimo Attack | c5 | — | — | — | no | Sicilian Defence | 629 |
| Sicilian Defense: Old Sicilian | e4, c5 | — | — | — | no | Sicilian Defence | 629 |
| Sicilian Defense: Smith-Morra Gambit | c5 | Smith–Morra Gambit | 752 | yes | yes | Sicilian Defence | 629 |
| Sicilian Defense: Staunton-Cochrane Variation | c5 | — | — | — | no | Sicilian Defence | 629 |

## Q3.2 Candidates the rule rejected (resolved to a page, but not an article of its own)

| candidate title | resolves to | why rejected |
|---|---|---|
| Chigorin Variation | Mikhail Chigorin | section |
| French Defence, Advance Variation | French Defence | section |
| Giuoco Pianissimo | Giuoco Piano | section |
| Main Line | Mainline | disambiguation |
| Mieses-Kotrč Variation | Scandinavian Defense | section |
| Mieses–Kotrč Variation | Scandinavian Defense | section |
| Soller Gambit | Englund Gambit | section |
| Traditional | Tradition | not chess |

## Q3.3 Wikipedia coverage per repertoire

Counted = an article of its own under the candidate rule **and** its lead holds the ECO line (the rule proposed in the findings).

| repertoire | lesson names | names with an article of their own | lessons | lessons with one | cards in those lessons | share of lesson reach |
|---|---|---|---|---|---|---|
| White 1.e4 | 27 | 11 | 34 | 13 | 24 of 65 | 0.648 |
| White 1.d4 | 15 | 5 | 34 | 6 | 9 of 59 | 0.083 |
| Black 1.e4 c5 | 9 | 3 | 24 | 6 | 13 of 46 | 0.129 |
| all (distinct names) | 48 | 17 (21 under the candidate rule alone) | | | | |

Lead lengths (characters, plain text): the 17 own articles 233–2,192, median 653; the 22 family articles (the name before the colon) 85–2,364, median 974. Every one of the 48 names has a family article. Five deeper names resolve only to a section of an article, one of them in a biography (Q3.2).

The candidate rule alone gave 21 names; the lead check removed 4: two wrong articles (French Defense: Exchange Variation → "Exchange variation", a general article; Petrov's Defense: Three Knights Game → "Three Knights Game", the article on another position) and two right ones whose lead has no move list (English Defence, 85 characters; London System). Each of the 17 counted titles was read against its ECO name by hand; the moves check is automatic.

## Q4.1 Public-domain books with notes on opening moves

| book | first published | author (death year) | where | notation | per-move notes | US | life + 70 countries (EU, UK, Brazil…) |
|---|---|---|---|---|---|---|---|
| *The Blue Book of Chess*, revised edition | 1910 (Winston; based on the 1870 edition) | Howard Staunton (1874); reviser not named | [Gutenberg #16377](https://www.gutenberg.org/ebooks/16377) | verbose descriptive ("P. to K's 4th.") | yes: lines by opening, text between moves, "(best)" marks; 85 games also given as PGN by the transcriber | public domain (published before 1931) | public domain (author died 1874; an anonymous revision runs 70 years from 1910) |
| *Chess Strategy* (English) | 1915 | Edward Lasker (1981); translator Julius du Mont (1956) | [Gutenberg #5614](https://www.gutenberg.org/ebooks/5614) | short descriptive ("P-K4") | yes, but the opening chapter is mostly prose; few move lines | public domain | **not** public domain until 1 Jan 2052 (Lasker); the translation until 1 Jan 2027 |
| *Chess and Checkers: the Way to Mastership* | 1918 | Edward Lasker (1981) | [Gutenberg #4913](https://www.gutenberg.org/ebooks/4913) | algebraic-like ("P-e4") | opening chapter (King's and Queen's Pawn openings); not measured | public domain | not until 2052 |
| *Chess Fundamentals* | 1921 | José Raúl Capablanca (1942) | [Gutenberg #33870](https://www.gutenberg.org/ebooks/33870) | descriptive ("P - K 4") | notes on a few annotated games; little opening theory; not measured | public domain | public domain since 2013 |
| *Modern Chess Openings* (eds. 1–3) | 1911, 1913, 1916 | R. C. Griffith (1955), J. H. White (1920) | scans only (no Gutenberg text found) | descriptive, tables with footnotes | yes (footnotes per move) | public domain | public domain since 1 Jan 2026 |
| *Common Sense in Chess* | 1896 | Emanuel Lasker (1941) | scan on the Internet Archive; no Gutenberg text found | descriptive | lectures with annotated opening lines | public domain | public domain |

Death years: Gutenberg author records, Wikipedia (Modern Chess Openings, Julius du Mont), VIAF. Life + 70 counts from 1 January after the death year. The founder has not named countries yet; the table gives the US and the life + 70 rule.

## Q4.2 Coverage of the three repertoires, measured by converting the books

`book_coverage.py` reads the numbered move lines, converts each move with python-chess (piece names, squares from the mover's side, "K's"/"Q's" qualifiers, pieces tracked from their home square), replays them from move 1 (a line numbered earlier than the current move starts a variation there) and compares position keys. "Note" = text between move lines after the move, or a "(best)", "?" or "!" mark (rough: it finds where text follows, not what it says).

| book (text range) | moves converted | not converted | distinct positions | positions with a note |
|---|---|---|---|---|
| Blue Book, chapters II–VI (King's Knight's Opening to Irregular Openings) | 5,402 | 136 (2.5%): 87 not parsed (prose fragments, unusual wording), 41 ambiguous, 8 no legal match | 3,694 | 224 |
| Chess Strategy, chapter IV (The Opening), column lines and runs in prose from move 1 | 118 | 25 | 90 | 29 |

| book | repertoire | tree positions | in the book | with a note | cards | cards the book reaches | … and plays your move | cards with a note (before or after your move) |
|---|---|---|---|---|---|---|---|---|
| Blue Book | White 1.e4 | 129 | 43 | 8 | 65 | 26 | 18 | 8 |
| Blue Book | White 1.d4 | 118 | 13 | 1 | 59 | 8 | 5 | 1 |
| Blue Book | Black 1.e4 c5 | 93 | 13 | 1 | 46 | 7 | 5 | 1 |
| Chess Strategy | White 1.e4 | 129 | 7 | 4 | 65 | 5 | 2 | 3 |
| Chess Strategy | White 1.d4 | 118 | 7 | 4 | 59 | 4 | 3 | 3 |
| Chess Strategy | Black 1.e4 c5 | 93 | 2 | 2 | 46 | 1 | 0 | 1 |

Hand check of the conversion: the first three Blue Book lines (Game the First, its variation, Game the Second: 67 moves) were printed in SAN and read against the book; every converted move matched. The Blue Book cards it reaches in White 1.e4 are on the lines 1.e4 e5 2.Nf3 (Nc6 Bc4 with Bc5 and Nf6, Petrov, Philidor, Damiano, 2…Qf6, 2…d5, 2…Bc5), 1…d5 and 1…c5 2.Nf3; in the Sicilian repertoire, 2.d4 cxd4 3.Qxd4 lines.

## Q4.3 Form of a note (one short line, credited)

The Blue Book ends a line with a verdict such as "You have an excellent position." (*The Blue Book of Chess*, 1910, Game the First). Notes are paragraphs in second person, with moves in the same verbose notation inside the text.

## Q5.1 Opt-in Lichess studies: what it takes

| step | how | source |
|---|---|---|
| Read a study | `GET https://lichess.org/api/study/{studyId}.pgn` (all chapters) or `/api/study/{studyId}/{chapterId}.pgn`; `comments=true` (default) keeps annotator comments in `{ }`; `variations=true` keeps side lines; CORS `Access-Control-Allow-Origin: *`; public studies need no token, private ones need OAuth `study:read` | lichess-org/api, `doc/specs/tags/studies/api-study-studyId.pgn.yaml` |
| List an author's studies | `GET /api/study/by/{username}` (ndjson metadata) | `api-study-by-username.yaml` |
| Map comments to positions | replay each chapter's main line and variations with chessops, key each comment by the position after the move it follows (same rule as Wikibooks pages) | core `positionKey()` |
| Grant (option A: line in the study) | the author writes a fixed line in the study (for example the first chapter's first comment): licence name and version (e.g. "CC BY-SA 4.0"), Lichess username; the app accepts a study only from a list kept in the repository, each entry checked by the founder | — |
| Grant (option B: form) | with Lichess OAuth (public version, §10 "later backend"): the author signs in, picks studies, ticks a licence; the server stores username, study id, licence, date | — |
| Credit | under each comment: author's Lichess name (linked), study name and chapter (linked), licence; like the Wikibooks credit | §6 |
| Limits | without a grant, D15 applies: comments are never shown to anyone but their owner | §3 D15 |

## Q6.1 Reviewed writing: what it would need (path only; reopening D5 is the founder's decision)

| item | human-written, reviewed (fits D5 as it stands: §6 "community comments … later") | machine-drafted, human-reviewed (needs principle 3 and D5 reopened) |
|---|---|---|
| who writes | founder, invited players, later the community | a language model drafts; a person edits |
| who reviews | a second person per note; titled players or community votes (§6 "later") | at least one person checks every claim against the engine and the bundle before it is shown |
| record | one file per position in the repository (key, text, author, reviewer, date, commit); or the backend's comments table with a review state | same, plus the draft, the model and its version, and the edit diff |
| licence | CC BY-SA 4.0 (matches Wikibooks share-alike; contributors agree in the pull request or form) | same; the drafts' terms depend on the model provider's terms |
| shown as | "Written by X, reviewed by Y" with a link to the record | needs a label of its own (for example "Drafted by software, reviewed by Y"), kept apart from "from game data" lines |
| cost per 100 positions (estimate, not measured) | about 5 min to write and 2 min to review each: **~12 hours**; the three repertoires have 170 cards | about 3–5 min to check and edit each: **~5–8 hours**, plus building the drafting step |
| risk | slow; depends on volunteers | each unreviewed or mis-reviewed sentence breaks principle 3 |

## Q7.1 Where each source fits (DIRECTIVES §13)

| source | pipeline | bundle | app | earliest phase |
|---|---|---|---|---|
| Data lines (T1–T4) | none | none: `moves` (games, results) and `positions` (evaluations) already hold every number | core: pure functions per card (rules of Q1.8, templates T1–T4); drill and line builder show them under the reason line | Phase 3 ("reasons shown"); small enough to follow Milestone 0 |
| Wikipedia leads | none; an index script like `wikibooks-index.ts` writes `data/wikipedia/index.json` (ECO name → article title, from the rule in Q3) | none | fetch the lead live from `en.wikipedia.org/w/api.php` (`origin=*`, `Api-User-Agent`), cache in IndexedDB, credit "Shortened from Wikipedia: {title}", history link, CC BY-SA 4.0; add Wikipedia to §10's external calls | Phase 5 (Explanations) |
| Blue Book notes | a one-off converter (as `book_coverage.py`) plus hand review of the notes; notes rewritten into SAN or shown with a notation note | none, or a static `data/books/blue-book.json` by position (public domain, can be committed) | show by position with "*The Blue Book of Chess* (1910), public domain" | Phase 5 |
| Opt-in studies | none | none | study PGN fetched live; consent list in the repository (option A) or the backend (option B) | option A: Phase 5; option B: Phase 9 (public) |
| Reviewed writing | review workflow (pull requests or backend) | none, or a comments table later | show with author and reviewer | Phase 9 (community); founder's own notes already fit §6 "the user's own … PGNs" |

## R.1 Requests to outside sites

| site | requests | what |
|---|---|---|
| en.wikipedia.org API | 14 | two runs of 7 (5 title batches of ≤ 50 with redirects, pageprops and categories; 2 extract batches of ≤ 20); ≥ 1.1 s apart; `Api-User-Agent` as in the brief |
| gutenberg.org | 6 | 4 plain-text books (#16377, #33870, #5614, #4913, kept outside the repository) and 2 catalogue search pages |
| GitHub (lichess-org repositories) | 9 | 8 through the gh API (lila `Advice.scala` twice, scalachess `eval.scala`, the Lichess API study specs folder and 2 spec files, 2 code searches) and 1 raw-file fetch that returned 404 |
| lichess.org | 2 | a blog post and the terms of service; both refused (403) |
| web search | 5 | Lichess study export, Gutenberg titles, *Common Sense in Chess*, *Modern Chess Openings*, Julius du Mont |
