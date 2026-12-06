import { readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import initSqlJs from 'sql.js';
import {
  bandLabel,
  buildEcoGraph,
  buildRepertoire,
  coveredReplies,
  ecoNameAt,
  formatEval,
  openingDataFromRows,
  parseEcoTsv,
  percent,
  sideToMove,
  splitLessons,
  terminalEvaluation,
  winPercent,
  type Card,
  type Evaluation,
  type MoveRow,
  type MoveStat,
  type OpeningData,
  type Pick,
  type PositionKey,
  type PositionRow,
  type Repertoire,
  type RepertoireSettings,
  type Side,
} from '../../src/index';

/*
 * Research for the explanation-sources spike (docs/shaping/spike-explanation-sources.md, ES-Q1 and
 * ES-Q2). Reads the committed bundle and the vendored ECO files, builds the three repertoires at
 * the plan's defaults, and counts the cards that would get each kind of data line under several
 * thresholds. Prints markdown tables and the sample lines; writes a JSON of the repertoires' card
 * keys and lesson names for the Wikipedia and book checks.
 *
 *   pnpm --filter @opening-trainer/core exec tsx scripts/research/explanation-lines.ts [out.json]
 *
 * Lines are fixed templates filled in with bundle numbers only; each ends "(from game data)".
 */

const root = new URL('../../../../', import.meta.url);
const SQL = await initSqlJs();

function loadData(): OpeningData {
  const db = new SQL.Database(gunzipSync(readFileSync(new URL('data/bundles/2025-09-800-rapid.sqlite.gz', root))));
  try {
    const rows = <T>(sql: string): T[] => (db.exec(sql)[0]?.values ?? []) as T[];
    return openingDataFromRows(
      rows<[string, string]>('SELECT key, value FROM meta'),
      rows<PositionRow>('SELECT key, games, eval_cp, eval_mate, eval_depth FROM positions'),
      rows<MoveRow>('SELECT from_key, uci, san, to_key, games, white, draws, black FROM moves'),
    );
  } finally {
    db.close();
  }
}

function loadEco() {
  const lines = ['a.tsv', 'b.tsv', 'c.tsv', 'd.tsv', 'e.tsv'].flatMap((file) => {
    const parsed = parseEcoTsv(readFileSync(new URL(`packages/core/data/eco/${file}`, root), 'utf8'), file);
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.error));
    return parsed.value;
  });
  const built = buildEcoGraph(lines);
  if (!built.ok) throw new Error(JSON.stringify(built.error));
  return built.value;
}

const data = loadData();
const eco = loadEco();
const ecoName = ecoNameAt(eco);
const band = bandLabel(data.meta);

/** The plan's Global Constraints. */
const SETTINGS: RepertoireSettings = { coverage: 100, minGames: 50, depth: 12, advantageStop: 60 };
const LESSON_LENGTH = 6;

const PICKS: { label: string; pick: Pick }[] = [
  { label: 'White 1.e4', pick: { id: 1, side: 'white', eco: 'B00', name: "King's Pawn Game", sans: ['e4'] } },
  { label: 'White 1.d4', pick: { id: 1, side: 'white', eco: 'A40', name: "Queen's Pawn Game", sans: ['d4'] } },
  { label: 'Black 1.e4 c5', pick: { id: 1, side: 'black', eco: 'B20', name: 'Sicilian Defense', sans: ['e4', 'c5'] } },
];

const FROM = '(from game data)';

// ---------- numbers per move ----------

function evaluationOf(key: PositionKey): Evaluation | undefined {
  return data.positions.get(key)?.evaluation ?? terminalEvaluation(key);
}

function total(key: PositionKey): number {
  return (data.positions.get(key)?.moves ?? []).reduce((s, m) => s + m.games, 0);
}

/** Score of `side` over a move's games: wins plus half the draws. */
function score(m: MoveStat, side: Side): number {
  return ((side === 'white' ? m.white : m.black) + m.draws / 2) / m.games;
}

interface MoveFacts {
  m: MoveStat;
  share: number;
  evaluation?: Evaluation;
  win?: number;
  score: number;
}

function factsAt(key: PositionKey): { facts: MoveFacts[]; total: number; best?: number } {
  const side = sideToMove(key);
  const moves = data.positions.get(key)?.moves ?? [];
  const t = total(key);
  const facts = moves
    .filter((m) => m.games > 0)
    .map((m) => {
      const evaluation = evaluationOf(m.to);
      return {
        m,
        share: t > 0 ? m.games / t : 0,
        ...(evaluation ? { evaluation, win: winPercent(evaluation, side) } : {}),
        score: score(m, side),
      };
    });
  const wins = facts.flatMap((f) => (f.win !== undefined ? [f.win] : []));
  return { facts, total: t, ...(wins.length > 0 ? { best: Math.max(...wins) } : {}) };
}

/** "3.Bc4" or "3…Nf6" for a move made at `ply` (the start is ply 0). */
function moveLabel(ply: number, san: string): string {
  const n = Math.floor(ply / 2) + 1;
  return ply % 2 === 0 ? `${n}.${san}` : `${n}…${san}`;
}

// ---------- definitions ----------

interface MistakeParams {
  /** Share of the position's games, in [0, 1]. */
  x: number;
  /** Win% points below the best move's. */
  y: number;
  /** The mover's score with the move is below this, in [0, 1]; 1 = no score condition. */
  z: number;
  /** Games behind the move's score (the minGames rule applied to the move). */
  g: number;
  /** Also require the score to be below the accepted move's by more than two standard errors. */
  sig?: boolean;
}

/** Your common mistakes at a card: moves other than the accepted ones. */
function yourMistakes(card: Card, p: MistakeParams): MoveFacts[] {
  const { facts, total: t, best } = factsAt(card.key);
  if (t < SETTINGS.minGames || best === undefined) return [];
  const acc = facts.find((f) => f.m.uci === card.accepted[0]);
  return facts.filter(
    (f) =>
      !card.accepted.includes(f.m.uci) &&
      f.win !== undefined &&
      f.share >= p.x &&
      best - f.win >= p.y &&
      f.m.games >= p.g &&
      f.score < p.z &&
      (!p.sig || (acc !== undefined && acc.score - f.score > twoSe(f.score, f.m.games, acc.score, acc.m.games))),
  );
}

interface AltParams {
  x: number;
  g: number;
  /** The alternative's score is at least the accepted move's minus this, in [0, 1]. */
  d: number;
  /** Also require the score difference to exceed two standard errors. */
  sig?: boolean;
}

/** Two standard errors of the difference between two scores over n1 and n2 games. */
function twoSe(s1: number, n1: number, s2: number, n2: number): number {
  const p = (s1 * n1 + s2 * n2) / (n1 + n2);
  return 2 * Math.sqrt(p * (1 - p) * (1 / n1 + 1 / n2));
}

/** Sound alternatives (within 4% of the best) to the accepted move at a card. */
function alternatives(card: Card, p: AltParams): MoveFacts[] {
  const { facts, total: t, best } = factsAt(card.key);
  if (t < SETTINGS.minGames || best === undefined) return [];
  if (card.reason.rule === 'pick') return [];
  const acc = facts.find((f) => f.m.uci === card.accepted[0]);
  if (!acc || acc.m.games < p.g) return [];
  return facts.filter(
    (f) =>
      !card.accepted.includes(f.m.uci) &&
      f.win !== undefined &&
      f.win >= best - 4 &&
      f.share >= p.x &&
      f.m.games >= p.g &&
      f.score >= acc.score - p.d &&
      (!p.sig || f.score - acc.score > twoSe(f.score, f.m.games, acc.score, acc.m.games)),
  );
}

/**
 * The opponent's common mistake that led to this card: the reply on the card's path (its last
 * move), judged at the position before it with the mistake rule from the opponent's side.
 */
function theirMistake(card: Card, rep: Repertoire, p: MistakeParams): MoveFacts | undefined {
  const parent = rep.sides[card.side].parents.get(card.key);
  const last = card.path.at(-1);
  if (!parent || !last) return undefined;
  const edge = parent.find((e) => e.uci === last.uci) ?? parent[0]!;
  const { facts, total: t, best } = factsAt(edge.from);
  if (t < SETTINGS.minGames || best === undefined) return undefined;
  const f = facts.find((x) => x.m.uci === edge.uci);
  if (!f || f.win === undefined) return undefined;
  return f.share >= p.x && best - f.win >= p.y && f.m.games >= p.g && f.score < p.z ? f : undefined;
}

interface WhenReply {
  reply: MoveStat;
  share: number;
  next?: string;
}

/** After the card's move: the covered replies, most played first, with your next move at each. */
function when(card: Card, rep: Repertoire): { replies: WhenReply[]; rarer: number; after: PositionKey } | undefined {
  if (card.stop) return undefined;
  const position = data.positions.get(card.key);
  const after = position?.moves.find((m) => m.uci === card.accepted[0])?.to;
  if (!after) return undefined;
  const reach = rep.sides[card.side].reach.get(after);
  if (reach === undefined) return undefined;
  const covered = coveredReplies(data, after, reach, SETTINGS);
  const moves = data.positions.get(after)?.moves ?? [];
  const t = total(after);
  const replies = moves
    .filter((m) => covered.has(m.uci))
    .map((m) => {
      const next = rep.cards.get(m.to);
      return { reply: m, share: m.games / t, ...(next ? { next: next.reason.san } : {}) };
    });
  return { replies, rarer: moves.filter((m) => m.games > 0).length - replies.length, after };
}

// ---------- templates ----------

function accFacts(card: Card): MoveFacts | undefined {
  return factsAt(card.key).facts.find((f) => f.m.uci === card.accepted[0]);
}

function mistakeLine(card: Card, f: MoveFacts): string {
  const acc = accFacts(card)!;
  const mv = moveLabel(card.ply, f.m.san);
  const av = moveLabel(card.ply, acc.m.san);
  const accEval = acc.evaluation ? `engine ${formatEval(acc.evaluation)}, ` : '';
  return (
    `${mv} is played here in ${percent(f.share)} of games at ${band}: engine ${formatEval(f.evaluation!)}, ` +
    `score ${percent(f.score)} over ${f.m.games} games. Your move ${av}: ${accEval}score ${percent(acc.score)} ${FROM}.`
  );
}

function altLine(card: Card, f: MoveFacts): string {
  const acc = accFacts(card)!;
  const mv = moveLabel(card.ply, f.m.san);
  const av = moveLabel(card.ply, acc.m.san);
  const accEval = acc.evaluation ? `engine ${formatEval(acc.evaluation)}, ` : '';
  return (
    `Also within 4% of the engine's best here: ${mv}, engine ${formatEval(f.evaluation!)}, played in ` +
    `${percent(f.share)} of games at ${band}, score ${percent(f.score)}. Your move ${av}: ${accEval}` +
    `played in ${percent(acc.share)}, score ${percent(acc.score)} ${FROM}.`
  );
}

function theirLine(card: Card, f: MoveFacts): string {
  const fromKey = card.path.length > 0 ? card.ply - 1 : 0;
  const mv = moveLabel(fromKey, f.m.san);
  const yours = 1 - f.score; // the opponent's score is f.score
  return (
    `${mv} is played here in ${percent(f.share)} of games at ${band}: engine ${formatEval(f.evaluation!)} after it; ` +
    `your side scored ${percent(yours)} over ${f.m.games} games ${FROM}.`
  );
}

function whenLine(card: Card, w: NonNullable<ReturnType<typeof when>>): string {
  const replyPly = card.ply + 1;
  const shown = w.replies.filter((r, i) => i < 2 || r.share >= 0.1);
  const parts = shown.map((r) => {
    const next = r.next ? `, then your ${moveLabel(replyPly + 1, r.next)}` : '';
    return `${moveLabel(replyPly, r.reply.san)} in ${percent(r.share)} of games${next}`;
  });
  const more = w.replies.length - shown.length;
  const moreText = more > 0 ? `; ${more} more replies you have cards for` : '';
  const rarer = `${moreText}${w.rarer > 0 ? `; ${w.rarer} rarer replies` : ''}`;
  return `After ${moveLabel(card.ply, card.reason.san)} at ${band}: ${parts.join('; ')}${rarer} ${FROM}.`;
}

// ---------- run ----------

const out: string[] = [];
const print = (s = '') => out.push(s);
const table = (head: string[], rows: (string | number)[][]) => {
  print(`| ${head.join(' | ')} |`);
  print(`|${head.map(() => '---').join('|')}|`);
  for (const r of rows) print(`| ${r.join(' | ')} |`);
  print();
};
const pct = (n: number, d: number) => (d === 0 ? '—' : `${((100 * n) / d).toFixed(1)}%`);

const reps = PICKS.map(({ label, pick }) => {
  const rep = buildRepertoire(data, eco, [pick], new Map(), SETTINGS);
  const cards = [...rep.cards.values()].filter((c) => c.side === pick.side);
  const lessons = splitLessons(rep, ecoName, LESSON_LENGTH);
  return { label, pick, rep, cards, lessons };
});

print('## Repertoires at the defaults');
table(
  ['repertoire', 'cards', 'lessons', 'cards with depth stop', 'cards with advantage stop', 'distinct lesson names'],
  reps.map((r) => [
    r.label,
    r.cards.length,
    r.lessons.length,
    r.cards.filter((c) => c.stop === 'depth').length,
    r.cards.filter((c) => c.stop === 'advantage').length,
    new Set(r.lessons.map((l) => l.name)).size,
  ]),
);

// Games behind each definition (minGames rule).
print('## Games behind the cards (minGames = 50)');
table(
  ['repertoire', 'cards', 'position ≥ 50 games', 'accepted move ≥ 50 games', 'cards with ≥ 1 other move ≥ 50 games', 'cards with ≥ 2 covered replies after the move', 'median games at the card'],
  reps.map((r) => {
    const totals = r.cards.map((c) => total(c.key)).sort((a, b) => a - b);
    const accG = r.cards.filter((c) => (accFacts(c)?.m.games ?? 0) >= 50).length;
    const other = r.cards.filter((c) => factsAt(c.key).facts.some((f) => !c.accepted.includes(f.m.uci) && f.m.games >= 50)).length;
    const branch = r.cards.filter((c) => (when(c, r.rep)?.replies.length ?? 0) >= 2).length;
    return [r.label, r.cards.length, totals.filter((t) => t >= 50).length, accG, other, branch, totals[Math.floor(totals.length / 2)]!];
  }),
);

// Mistake sweep.
const xs = [0.02, 0.05, 0.1];
const ys = [5, 10, 15];
const zs = [1, 0.45, 0.4];
print('## Your common mistake: cards with ≥ 1 line (G = 50 games behind the move)');
{
  const rows: (string | number)[][] = [];
  for (const x of xs)
    for (const y of ys)
      for (const z of zs) {
        const p = { x, y, z, g: 50 };
        rows.push([
          `${x * 100}%`,
          y,
          z === 1 ? 'none' : `< ${z * 100}%`,
          ...reps.map((r) => {
            const n = r.cards.filter((c) => yourMistakes(c, p).length > 0).length;
            return `${n} (${pct(n, r.cards.length)})`;
          }),
        ]);
      }
  table(['X share', 'Y win drop', 'Z score', ...reps.map((r) => r.label)], rows);
}

print("## Your common mistake, also below your move's score by more than two standard errors (G = 50)");
{
  const rows: (string | number)[][] = [];
  for (const x of xs)
    for (const y of ys) {
      const p = { x, y, z: 1, g: 50, sig: true };
      const q = { x, y, z: 0.45, g: 50, sig: true };
      rows.push([
        `${x * 100}%`,
        y,
        ...reps.map((r) => {
          const n = r.cards.filter((c) => yourMistakes(c, p).length > 0).length;
          const m = r.cards.filter((c) => yourMistakes(c, q).length > 0).length;
          return `${n} (${pct(n, r.cards.length)}) / ${m}`;
        }),
      ]);
    }
  table(['X share', 'Y win drop', ...reps.map((r) => `${r.label}: sig / sig and < 45%`)], rows);
}

print("## Their common mistake (the reply that led to the card): cards with a line (G = 50)");
{
  const rows: (string | number)[][] = [];
  for (const x of xs)
    for (const y of ys)
      for (const z of zs) {
        const p = { x, y, z, g: 50 };
        rows.push([
          `${x * 100}%`,
          y,
          z === 1 ? 'none' : `< ${z * 100}%`,
          ...reps.map((r) => {
            const n = r.cards.filter((c) => theirMistake(c, r.rep, p)).length;
            return `${n} (${pct(n, r.cards.length)})`;
          }),
        ]);
      }
  table(['X share', 'Y win drop', 'Z their score', ...reps.map((r) => r.label)], rows);
}

print('## Good alternative: cards with ≥ 1 line (sound: within 4 win% of the best; G = 50)');
{
  const rows: (string | number)[][] = [];
  for (const x of [0.05, 0.1, 0.2])
    for (const d of [1, 0.02, 0, -1]) {
      const p = d === -1 ? { x, g: 50, d: 0, sig: true } : { x, g: 50, d };
      rows.push([
        `${x * 100}%`,
        d === 1 ? 'none' : d === 0 ? '≥ yours' : d === -1 ? 'above yours by > 2 SE' : `≥ yours − ${d * 100}`,
        ...reps.map((r) => {
          const n = r.cards.filter((c) => alternatives(c, p).length > 0).length;
          return `${n} (${pct(n, r.cards.length)})`;
        }),
      ]);
    }
  table(['X share', 'score', ...reps.map((r) => r.label)], rows);
}

function whenSplit(w: NonNullable<ReturnType<typeof when>>): boolean {
  const big = w.replies.filter((r) => r.share >= 0.1);
  return big.length >= 2 && new Set(big.map((r) => r.next ?? '')).size >= 2;
}

print('## When (covered replies after your move, with your next move): cards with a line');
{
  const rows: (string | number)[][] = [];
  const variants: [string, (w: NonNullable<ReturnType<typeof when>>) => boolean][] = [
    ['≥ 1 covered reply', (w) => w.replies.length >= 1],
    ['≥ 2 covered replies', (w) => w.replies.length >= 2],
    ['≥ 2, second reply ≥ 20%', (w) => w.replies.length >= 2 && w.replies[1]!.share >= 0.2],
    ['≥ 2, your next moves differ', (w) => w.replies.length >= 2 && new Set(w.replies.map((r) => r.next)).size >= 2],
    ['≥ 2 replies of ≥ 10% with different next moves', whenSplit],
  ];
  for (const [name, test] of variants) {
    rows.push([
      name,
      ...reps.map((r) => {
        const n = r.cards.filter((c) => {
          const w = when(c, r.rep);
          return w !== undefined && test(w);
        }).length;
        return `${n} (${pct(n, r.cards.length)})`;
      }),
    ]);
  }
  table(['rule', ...reps.map((r) => r.label)], rows);
}

// Chosen thresholds.
const MISTAKE: MistakeParams = { x: 0.05, y: 10, z: 0.45, g: 50 };
const ALT: AltParams = { x: 0.1, g: 50, d: 0, sig: true };
const whenRule = whenSplit;

print('## Chosen thresholds: cards with each line, and with any line');
{
  const rows = reps.map((r) => {
    const m = r.cards.filter((c) => yourMistakes(c, MISTAKE).length > 0);
    const t = r.cards.filter((c) => theirMistake(c, r.rep, MISTAKE));
    const a = r.cards.filter((c) => alternatives(c, ALT).length > 0);
    const w = r.cards.filter((c) => {
      const x = when(c, r.rep);
      return x !== undefined && whenRule(x);
    });
    const any = new Set([...m, ...t, ...a, ...w].map((c) => c.key)).size;
    return [
      r.label,
      r.cards.length,
      `${m.length} (${pct(m.length, r.cards.length)})`,
      `${t.length} (${pct(t.length, r.cards.length)})`,
      `${a.length} (${pct(a.length, r.cards.length)})`,
      `${w.length} (${pct(w.length, r.cards.length)})`,
      `${any} (${pct(any, r.cards.length)})`,
    ];
  });
  table(['repertoire', 'cards', 'your mistake', 'their mistake', 'alternative', 'when', 'any'], rows);
}

// Mistake lines per card and the moves' games, for the chosen rule.
print('## Chosen mistake rule: lines per card and games behind them');
{
  const rows = reps.map((r) => {
    const per = r.cards.map((c) => yourMistakes(c, MISTAKE));
    const lines = per.flat();
    const g = lines.map((f) => f.m.games).sort((a, b) => a - b);
    return [
      r.label,
      lines.length,
      per.filter((l) => l.length > 1).length,
      g.length ? g[0]! : '—',
      g.length ? g[Math.floor(g.length / 2)]! : '—',
      lines.length ? percent(lines.reduce((s, f) => s + f.score, 0) / lines.length) : '—',
    ];
  });
  table(['repertoire', 'mistake lines', 'cards with > 1', 'fewest games', 'median games', 'mean score'], rows);
}

// Sample lines: deterministic picks, most reached cards first, spread over kinds and repertoires.
print('## Sample lines (filled in by code)');
{
  const samples: string[] = [];
  const take = (kind: string, rIndex: number, n: number, make: (c: Card, r: (typeof reps)[number]) => string | undefined) => {
    const r = reps[rIndex]!;
    const cards = [...r.cards].sort((a, b) => b.reach - a.reach || (a.key < b.key ? -1 : 1));
    let got = 0;
    for (const c of cards) {
      if (got >= n) break;
      const line = make(c, r);
      if (line) {
        samples.push(`${kind} · ${r.label} · card "${c.name || 'Starting position'}" after ${c.path.map((m, i) => moveLabel(i, m.san)).join(' ') || '(start)'}\n  ${line}`);
        got++;
      }
    }
  };
  const mk = (c: Card) => {
    const f = yourMistakes(c, MISTAKE)[0];
    return f && mistakeLine(c, f);
  };
  const ak = (c: Card) => {
    const f = alternatives(c, ALT)[0];
    return f && altLine(c, f);
  };
  const tk = (c: Card, r: (typeof reps)[number]) => {
    const f = theirMistake(c, r.rep, MISTAKE);
    return f && theirLine(c, f);
  };
  const wk = (c: Card, r: (typeof reps)[number]) => {
    const w = when(c, r.rep);
    return w && whenRule(w) ? whenLine(c, w) : undefined;
  };
  take('Your mistake', 0, 1, mk);
  take('Your mistake', 1, 1, mk);
  take('Your mistake', 2, 1, mk);
  take('Alternative', 0, 1, ak);
  take('Alternative', 1, 1, ak);
  take('Alternative', 2, 1, ak);
  take('Their mistake', 0, 2, tk);
  take('When', 0, 1, wk);
  take('When', 1, 1, wk);
  take('When', 2, 1, wk);
  samples.forEach((s, i) => print(`${i + 1}. ${s}`));
  print();
}

console.log(out.join('\n'));

// Export for the Wikipedia and book checks.
const exportPath = process.argv[2];
if (exportPath) {
  const json = reps.map((r) => ({
    label: r.label,
    side: r.pick.side,
    cards: r.cards.map((c) => ({ key: c.key, path: c.path.map((m) => m.uci), move: c.accepted[0], name: c.name })),
    positions: [...r.rep.sides[r.pick.side].reach.keys()],
    lessons: r.lessons.map((l) => ({ name: l.name, cards: l.cards.length, reach: l.reach })),
  }));
  writeFileSync(exportPath, JSON.stringify(json, null, 1));
}
