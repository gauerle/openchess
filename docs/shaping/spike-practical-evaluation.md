# Spike: practical evaluation (when a line stops)

Status: answered for PE-Q1–Q6 (run 47579777919, 2026-12-05); PE-Q7 waits for game import · Founder request: "a combination of parameters that gets better as the user inputs its data and we expand our database … a statistic that better predicts the appropriate evaluation so the player knows when to stop and how it can proceed to train another sequence or variation."

## Context

The advantage stop (DIRECTIVES §4.2) ends a line once your move reaches a position you are likely to win. Version 1 uses a fixed rule over three signals from the bundle: the engine evaluation after each reply people play at your rating (weighted by how often it is played), your game score at your rating, and no covered refutation. Its parameters (60% target, 50% floor, `minGames`) are guesses.

The engine's number is not the question we care about. The question is: **against players at your rating, from this position, what score do you get?** An engine evaluation of +1.0 means different things at 800 and at 2300.

## What is known (first search, 2026-12-05)

| Finding | Source |
|---|---|
| Lichess's win-probability curve (k = 0.00368208) was fitted to games of about 2300-rated players; any such curve is tied to a rating pool and time control | [jk_182: Expected score of grandmasters](https://lichess.org/@/jk_182/blog/expected-score-of-grandmasters-based-on-evaluation/GB9sX2ab), [Comparing ways to calculate accuracy](https://lichess.org/@/jk_182/blog/comparing-different-ways-to-calculate-accuracy/6aeYnbh8), [tolius: how Lichess decides](https://lichess.org/@/tolius/blog/blunder-mistake-or-inaccuracy-how-does-lichess-decide/lGMJZrYw) |
| Stronger players convert the same evaluation more often: a grandmaster refit gives a much steeper curve | [Expected score of grandmasters (Substack)](https://chessenginelab.substack.com/p/expected-score-of-grandmasters), [Expected scores for chess positions](https://chessenginelab.substack.com/p/expected-scores-for-chess-positions) |
| Stockfish's own WDL model predicts win/draw/loss from the evaluation **and** game progress (material or move number), fitted on engine self-play, not humans | [official-stockfish/WDL_model](https://github.com/official-stockfish/WDL_model), [vondele/wdl_model](https://github.com/vondele/wdl_model) |
| Lc0 rescales its WDL by a calibration Elo and contempt (rating gap); the same contempt matters more at lower Elo | [Lc0 v0.30 WDL rescale/contempt](https://lczero.org/blog/2023/07/the-lc0-v0.30.0-wdl-rescale/contempt-implementation), [Sadler on WDL contempt](https://lczero.org/blog/2024/03/gm-matthew-sadler-on-wdl-contempt) |
| Maia models predict the move a human at a given rating plays (Maia-2: one model with rating as input; Maia-3 announced for 600–2600) | [Maia (arXiv 2006.01855)](https://arxiv.org/pdf/2006.01855), [Maia-2 (arXiv 2409.20553)](https://arxiv.org/html/2409.20553v1) |

What this means for us: the 800–999 curve must be **fitted on 800–999 games**. The Lichess games we already sample carry `[%eval]` comments in analysed games, so the data to fit it is already in the pipeline's input.

## Proposed model, in stages

| Stage | What predicts "your score from here" | Gets better when |
|---|---|---|
| **V1** (fallback) | The fixed three-signal rule of §4.2, parameters in one object; Task 5C builds it only if the spike does not support V2 yet | — |
| **V2** (Task 5C if the spike supports it) | Expected score = f(evaluation, ply or material, rating band, time control), fitted on analysed games in the bundle's band; replaces the Lichess curve inside signal 1; signal 2 (observed score) blended in with weight growing with its game count | More months and bands in the bundle |
| **V3** (with game import, Phase 3+) | V2 adjusted for you: your results from positions at given evaluations, shrunk toward the population curve until you have enough games | Your own games |

Rules that stay in every stage: one stop decision per position (move order does not change it); a covered reply that refutes the move keeps the line going; the numbers are shown as "from game data", never as prose (D5).

## Questions

| # | Question |
|---|---|
| **PE-Q1** | How many analysed games at 800–999 rapid does one month give, and how are their evaluations distributed by ply? |
| **PE-Q2** | What curve fits score vs evaluation at 800–999 (logistic in cp; with ply or material as a second input)? How far is it from the Lichess curve? |
| **PE-Q3** | How should the observed score (signal 2) and the fitted expected score (signal 1) be blended — a fixed game-count weight, or a Bayesian (beta-binomial) prior from the curve? |
| **PE-Q4** | Is "replies weighted by frequency" better than the position's own evaluation run through the fitted curve, judged by predicting held-out game results? |
| **PE-Q5** | What target score and refutation floor make lines stop where players at this level actually win, measured on held-out games? |
| **PE-Q6** | What does the bundle need to store for V2 (fitted parameters per band in `meta`, or a small table)? |
| **PE-Q7** | For V3: how many of your own games before your adjustment counts, and how is it shown to you? |

## Acceptance

The spike is complete when we can describe the fitted curve for 800–999 rapid and how far it is from the Lichess curve, how signals 1 and 2 are combined and why, the target and floor values backed by held-out games, and the pipeline and bundle changes needed for V2.

## Findings (run 47579777919 on the 1,271,577-game sample, 80/20 split; tables in `spike-practical-evaluation-report.md`)

| # | Answer (numbers from game data) | Table |
|---|---|---|
| PE-Q1 | 208,366 games (16.4%) carry evaluations, on nearly every ply. Analysed games match all games by rating (16–17% in every 50-point band) but have fewer draws (2.3% vs 4.7%) and are longer (median 54 plies vs 49). | Q1.1–Q1.6 |
| PE-Q2 | At 800–999 rapid an evaluation is worth much less than Lichess's curve says: fitted k = 0.00218 per cp, **0.59 × Lichess's k**. +1.0 scores about 53% (Lichess: 59%), +2.0 about 58% (68%), +3.0 about 63% (75%), +5.0 about 73% (86%). The Lichess curve is overconfident: where it predicts 84%, players score 67%. Ply or material add almost nothing (k is 0.0021–0.0026 across ply buckets). | Q2.1–Q2.4 |
| PE-Q3 | A beta-binomial blend works best: observed score at the band, with a prior from the engine-over-replies estimate worth **m ≈ 60 games**. A fixed ramp (full weight on the observed score from about 130 games) is almost as good. With few games the engine estimate leads; with many, the games do. | Q3.1–Q3.2 |
| PE-Q4 | In opening positions every predictor is weak: the best improves log-loss over a constant by only about 1% (0.6926 → 0.6851), because games at this level are decided later. Ranking: blend (v) > ramp (vi) > replies weighted by frequency through the fitted curve (iii) > own evaluation (i, ii) > raw observed score (iv, worst: noisy). | Q4.1–Q4.2 |
| PE-Q5 | Stopping at a 60% target is honest: stopped positions actually score 65–66% on held-out games (10th percentile 0.54–0.58 for positions with ≥ 20 games), for the version 1 rule and for the blend alike. The refutation floor rarely changes anything at 40–50%; at 55% it removes some stops. | Q5.1 |
| PE-Q6 | V2 needs one meta row (`practical_eval`, about 180 bytes: the fitted k per ply bucket, the side-to-move intercepts and m). Everything else is in bundle schema v1. | Q6.1 |

Caveats: m and the ramp N are fitted on the test split (one parameter each, slightly optimistic). "Covered reply" used ≥ 5% of a position's reply games as a stand-in for the coverage goal. Evaluations are Lichess's own analysis, not the bundle's deeper cloud evaluations.

## Recommendation for Task 5C (confirmed by the founder, 2026-12-05: "build blend")

- **Expected score at your rating** for the position after your move = beta-binomial blend: prior mean = replies weighted by how often they are played at your rating, each scored through the fitted 800–999 curve; prior strength m = 60 games; observations = your side's wins + half draws in the games that reached the position. One number, shown as "about X% at your level (from game data)".
- **Stop** when that number is ≥ `advantageStop` (default 60%) and no covered reply scores below 50% for you through the fitted curve. This replaces version 1's checks 1 and 2; check 3 stays.
- **Parameters pinned** from this run in `packages/core` (with a source note, like the ECO data) until the pipeline writes the `practical_eval` meta row on each build; refitting as bundles grow is then automatic. Your own games (V3) enter later as extra observations on top of the same prior.
