# Practical evaluation model (pinned)

The advantage stop (DIRECTIVES.md §4.2) blends an engine prior, read through a win curve fitted on games at your rating, with your game score. Until the pipeline writes the fitted model to each bundle's `meta` (`practical_eval`), the values are pinned in `packages/core/src/practical-eval.ts` as `PRACTICAL_800_999_RAPID`.

- **Run:** GitHub Actions run `47579777919`, workflow "Research: practical evaluation", branch `phase-2`, head `abbcfbea42fc83ee45b9b34bd1d02b2e2b68d889` (2026-12-05)
- **Analysis code:** `tools/pipeline/research/practical_eval.py` at commit `f51383f73f03c60329e9ac256842bc2c4ed37b6a`
- **Bundle:** `data/bundles/2025-09-800-rapid.sqlite.gz` from commit `14e4eee51f137cc49cbd27cfb61708c78881ca5c` (2025-09, `rating_band` 800-1000, `time_control` rapid, 1,271,577 games sampled; sha256 `75e1fe8683cefef882cf757969ad18c70564fac174affd21f5e9b0d9c580239b`)
- **Report:** `docs/shaping/spike-practical-evaluation-report.md` (tables Q2.1–Q2.3, Q3.1, Q6.1); findings in `docs/shaping/spike-practical-evaluation.md`

## Values

The meta JSON of table Q6.1, as the run wrote it:

```json
{"b_black":-0.0990949,"b_white":-0.125568,"cp_clamp":1000,"eval_scale":"cp","k_11_20":0.00208056,"k_1_10":0.0026342,"k_21_30":0.0021099,"k_31_40":0.00225336,"m":59.71,"model":"c_ply"}
```

| Field in `PracticalModel` | Value | From |
|---|---|---|
| `band`, `timeControl` | `'800-1000'`, `'rapid'` | the bundle's `meta.rating_band`, `meta.time_control` |
| `cpClamp` | 1000 | `cp_clamp` |
| `k` (per cp) | 0.0026342, 0.00208056, 0.0021099, 0.00225336 | `k_1_10`, `k_11_20`, `k_21_30`, `k_31_40` (the last is used past ply 40 too) |
| `intercept` | white −0.125568, black −0.0990949 | `b_white`, `b_black` (by side to move) |
| `m` | 59.71 | `m` (fitted 59.7096, table Q3.1) |

Refutation check: the spike's Q5.1 validated the stop with a covered reply defined as one holding at least 5% of the position's reply games (a stand-in). Core uses the coverage goal instead, as DIRECTIVES.md §4.2 says: a reply is covered when `reach × games / Σ ≥ 1 / coverage` (with Σ ≥ `minGames`).

Curve (model `c_ply`): expected score of the side to move = 1 / (1 + e^−(k[bucket(ply)] × cp + intercept[side to move])), with cp from the side to move's view, clamped to ±1000, a mate counted as ±1000; bucket = ⌊(ply − 1) / 10⌋ limited to 0–3. Ply p is the position after p half-moves. `test/practical-eval.test.ts` checks `expectedScore` against values from the research code's `predict('c_ply', …)`.

## To update

1. Run the "Build bundle" workflow if the bundle changes, then "Research: practical evaluation" on the same branch (it reads the cached game sample and the committed bundle).
2. Copy the new meta JSON from the report's table Q6.1 into `PRACTICAL_800_999_RAPID` (or a new `PracticalModel` in `PRACTICAL_MODELS` for another band or time control), and change the run, commits, bundle and values above.
3. Run `pnpm --filter @opening-trainer/core test`. The recorded real-bundle numbers in `test/repertoire.test.ts` and `test/lessons.test.ts`, and the research values in `test/practical-eval.test.ts`, will need updating too.

Commit the model and this file together.
