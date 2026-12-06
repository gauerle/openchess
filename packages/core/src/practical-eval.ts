import { terminalEvaluation, type Evaluation, type OpeningData, type Side } from './opening-data';
import type { PositionKey } from './position-key';

/** The settings the estimate reads (a `RepertoireSettings` has them). */
export interface PracticalSettings {
  /** Coverage goal N: a reply is covered when its reach is at least 1 / N. */
  coverage: number;
  /** Replies count only when Σ of their games is at least this. */
  minGames: number;
  /** Stop at this expected score, in percent; above 100 never. */
  advantageStop: number;
}

/**
 * The expected score of the side to move at one rating band and time control, fitted on games
 * (DIRECTIVES.md §4.2; spike `docs/shaping/spike-practical-evaluation.md`, model `c_ply`):
 * score = 1 / (1 + e^−(k[bucket] × cp + intercept[side to move])), cp from the side to move's view.
 */
export interface PracticalModel {
  /** The bundle's `meta.rating_band` the model was fitted on, e.g. '800-1000'. */
  band: string;
  /** The bundle's `meta.time_control`, e.g. 'rapid'. */
  timeControl: string;
  /** Centipawns are clamped to ±cpClamp; a mate counts as ±cpClamp. */
  cpClamp: number;
  /** Per centipawn, for plies 1–10, 11–20, 21–30 and 31 onwards (31–40's fit is used past ply 40). */
  k: readonly [number, number, number, number];
  /** By side to move. */
  intercept: Readonly<Record<Side, number>>;
  /** Prior strength of the blend, in games. */
  m: number;
  /** Where the values come from. */
  source: string;
}

/**
 * Pinned from GitHub Actions run 47579777919 ("Research: practical evaluation", branch phase-2,
 * analysis code f51383f, bundle 2025-09-800-rapid at 14e4eee): the meta JSON of the spike
 * report's table Q6.1. See `packages/core/data/practical/SOURCE.md`.
 */
export const PRACTICAL_800_999_RAPID: PracticalModel = {
  band: '800-1000',
  timeControl: 'rapid',
  cpClamp: 1000,
  k: [0.0026342, 0.00208056, 0.0021099, 0.00225336],
  intercept: { white: -0.125568, black: -0.0990949 },
  m: 59.71,
  source: 'run 47579777919 (spike report Q6.1)',
};

/** Every pinned model; `practicalModelFor` picks one by the bundle's band and time control. */
export const PRACTICAL_MODELS: readonly PracticalModel[] = [PRACTICAL_800_999_RAPID];

/**
 * The pinned model for a bundle's `meta` (`rating_band` and `time_control`), or `undefined` when
 * none matches: without a model the advantage stop is off.
 */
export function practicalModelFor(meta: Readonly<Record<string, string>>): PracticalModel | undefined {
  return PRACTICAL_MODELS.find((m) => m.band === meta.rating_band && m.timeControl === meta.time_control);
}

/** Index of the ply bucket: 1–10 → 0, 11–20 → 1, 21–30 → 2, 31 and beyond → 3 (ply 0 counts as 1–10). */
function bucket(ply: number): number {
  return Math.min(3, Math.max(0, Math.floor((ply - 1) / 10)));
}

/**
 * Expected score (0–1) of the side to move `toMove` in a position at `ply` with evaluation `e`
 * (White's view). Centipawns are clamped to ±cpClamp, a mate counts as ±cpClamp for the side that
 * mates; an evaluation with neither counts as 0.
 */
export function expectedScore(model: PracticalModel, e: Evaluation, toMove: Side, ply: number): number {
  const clamp = model.cpClamp;
  const white =
    e.mate !== undefined ? (e.mate > 0 ? clamp : -clamp) : Math.max(-clamp, Math.min(clamp, e.cp ?? 0));
  const cp = toMove === 'white' ? white : -white;
  const x = model.k[bucket(ply)]! * cp + model.intercept[toMove];
  return 1 / (1 + Math.exp(-x));
}

export interface PracticalEstimate {
  /** Your expected score from the engine: over the replies people play, else the position's own evaluation. */
  prior?: number;
  priorFrom: 'replies' | 'own' | 'none';
  /** Games at your rating that reached the position, by every bundle move into it. */
  games: number;
  /** Your wins plus half the draws in those games. */
  points: number;
  /** (m × prior + points) / (m + games); undefined with no prior (then no advantage stop). */
  expected?: number;
  /** Covered replies (uci) that leave you below 0.5, or that have no evaluation. */
  refutedBy: string[];
  /** The line stops after your move into this position (§4.2). */
  stops: boolean;
}

const other = (side: Side): Side => (side === 'white' ? 'black' : 'white');

interface Totals {
  games: number;
  white: number;
  draws: number;
  black: number;
}

/** Per position, the totals of every bundle move into it; built once per `OpeningData`. */
const intoCache = new WeakMap<OpeningData, ReadonlyMap<PositionKey, Totals>>();

function totalsInto(data: OpeningData): ReadonlyMap<PositionKey, Totals> {
  const known = intoCache.get(data);
  if (known) return known;
  const into = new Map<PositionKey, Totals>();
  for (const position of data.positions.values()) {
    for (const m of position.moves) {
      const t = into.get(m.to);
      if (t) {
        t.games += m.games;
        t.white += m.white;
        t.draws += m.draws;
        t.black += m.black;
      } else {
        into.set(m.to, { games: m.games, white: m.white, draws: m.draws, black: m.black });
      }
    }
  }
  intoCache.set(data, into);
  return into;
}

/**
 * Your expected score at your rating in `key`, the position after your move (the opponent to
 * move, at `ply`), and whether the line stops there (DIRECTIVES.md §4.2, blended model).
 *
 * Prior: when the replies from `key` have Σ games ≥ minGames and the replies whose position has an
 * evaluation (the bundle's, else a finished game's) hold at least half of them, the
 * games-weighted mean of `expectedScore(model, eval, side, ply + 1)` over those replies; else
 * `1 − expectedScore(model, eval, opponent, ply)` from the position's own evaluation; else none,
 * and then no `expected`. Games and points: every bundle move into `key`, whatever the move order
 * (DIRECTIVES.md 1.6), with your wins plus half the draws.
 *
 * A reply is covered when Σ ≥ minGames and `reach × games / Σ ≥ 1 / coverage`. The line stops when
 * `key` is checkmate (you delivered it), or when `expected ≥ advantageStop / 100` and no covered
 * reply refutes the move. With `advantageStop` above 100 it never stops. Bundle data only: the
 * book-first rule (no stop while ECO theory continues) is applied by `buildRepertoire`.
 */
export function practicalEstimate(
  data: OpeningData,
  model: PracticalModel,
  side: Side,
  key: PositionKey,
  ply: number,
  reach: number,
  settings: PracticalSettings,
): PracticalEstimate {
  const evaluationOf = (k: PositionKey): Evaluation | undefined =>
    data.positions.get(k)?.evaluation ?? terminalEvaluation(k);

  const into = totalsInto(data).get(key);
  const games = into?.games ?? 0;
  const points = into ? (side === 'white' ? into.white : into.black) + into.draws / 2 : 0;

  const replies = data.positions.get(key)?.moves ?? [];
  const total = replies.reduce((sum, m) => sum + m.games, 0);
  const goal = 1 / settings.coverage;
  let evaluatedGames = 0;
  let weighted = 0;
  const refutedBy: string[] = [];
  for (const reply of replies) {
    const evaluation = evaluationOf(reply.to);
    const score = evaluation && expectedScore(model, evaluation, side, ply + 1);
    if (score !== undefined && reply.games > 0) {
      evaluatedGames += reply.games;
      weighted += score * reply.games;
    }
    const covered = total >= settings.minGames && (reach * reply.games) / total >= goal;
    if (covered && (score === undefined || score < 0.5)) refutedBy.push(reply.uci);
  }

  let prior: number | undefined;
  let priorFrom: PracticalEstimate['priorFrom'] = 'none';
  const own = evaluationOf(key);
  if (total >= settings.minGames && total > 0 && 2 * evaluatedGames >= total) {
    prior = weighted / evaluatedGames;
    priorFrom = 'replies';
  } else if (own) {
    prior = 1 - expectedScore(model, own, other(side), ply);
    priorFrom = 'own';
  }

  const expected = prior !== undefined ? (model.m * prior + points) / (model.m + games) : undefined;

  const checkmate = terminalEvaluation(key)?.mate !== undefined;
  const stops =
    settings.advantageStop <= 100 &&
    (checkmate || (expected !== undefined && expected >= settings.advantageStop / 100 && refutedBy.length === 0));

  return {
    ...(prior !== undefined ? { prior } : {}),
    priorFrom,
    games,
    points,
    ...(expected !== undefined ? { expected } : {}),
    refutedBy,
    stops,
  };
}
