import { beforeAll, describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { Chess, normalizeMove } from 'chessops/chess';
import { parseFen } from 'chessops/fen';
import { parseUci } from 'chessops/util';
import {
  buildEcoGraph,
  buildRepertoire,
  positionKey,
  practicalEstimate,
  practicalModelFor,
  sideToMove,
  terminalEvaluation,
  type AcceptedEntry,
  type EcoGraph,
  type OpeningData,
  type Pick,
  type PositionKey,
  type PracticalModel,
  type RepertoireSettings,
  type Side,
  type SideTree,
} from '../src/index';
import { loadBundleData } from './bundle-data';
import { loadVendoredEco } from './eco-data';

const start = positionKey(Chess.default());
const none = new Map<PositionKey, AcceptedEntry>();

// White 1.e4 and 1.d4, and a Black Sicilian (1.e4 c5) whose scope opens only after 1.e4.
const picks: Pick[] = [
  { id: 1, side: 'white', eco: 'B00', name: "King's Pawn Game", sans: ['e4'] },
  { id: 1, side: 'white', eco: 'A40', name: "Queen's Pawn Game", sans: ['d4'] },
  { id: 1, side: 'black', eco: 'B20', name: 'Sicilian Defense', sans: ['e4', 'c5'] },
];

let data: OpeningData;
let eco: EcoGraph;
let model: PracticalModel;
beforeAll(() => {
  data = loadBundleData();
  model = practicalModelFor(data.meta)!;
  expect(model).toBeDefined();
  const graph = buildEcoGraph(loadVendoredEco());
  if (!graph.ok) throw new Error(JSON.stringify(graph.error));
  eco = graph.value;
});

const pickArb = fc.constantFrom(...picks);
/** Coverage in [20, 2000], depth in [1, 15], advantage stop in {55, …, 90} or off (101). */
const settingsArb: fc.Arbitrary<RepertoireSettings> = fc.record({
  coverage: fc.integer({ min: 20, max: 2000 }),
  minGames: fc.constant(50),
  depth: fc.integer({ min: 1, max: 15 }),
  advantageStop: fc.oneof(fc.integer({ min: 55, max: 90 }), fc.constant(101)),
});

/** Your move number at a card on ply `ply`: ⌊ply / 2⌋ + 1. */
const moveNumber = (ply: number): number => Math.floor(ply / 2) + 1;

/**
 * Whether the advantage stop applies at `key`, a tree position after your move (§4.2): a checkmate
 * you deliver; else, with no ECO theory after `key` (book first), the practical estimate from its
 * ply and tree reach. Never with the stop off.
 */
function advantageAt(plyOf: (k: PositionKey) => number, tree: SideTree, key: PositionKey, side: Side,
  settings: RepertoireSettings): boolean {
  if (settings.advantageStop > 100) return false;
  if (terminalEvaluation(key)?.mate !== undefined) return true;
  if ((eco.nodes.get(key)?.edges.length ?? 0) > 0) return false;
  return practicalEstimate(data, model, side, key, plyOf(key), tree.reach.get(key)!, settings).stops;
}

/** The position after `uci` (standard UCI) from `from`. */
function after(from: PositionKey, uci: string): PositionKey {
  const known = data.positions.get(from)?.moves.find((m) => m.uci === uci);
  if (known) return known.to;
  const pos = Chess.fromSetup(parseFen(from).unwrap()).unwrap();
  pos.play(normalizeMove(pos, parseUci(uci)!));
  return positionKey(pos);
}

/** The ply of each tree position from its parents; all parents of a position sit one layer above it. */
function pliesOf(tree: SideTree): (key: PositionKey) => number {
  const plies = new Map<PositionKey, number>([[start, 0]]);
  const plyOf = (key: PositionKey): number => {
    const known = plies.get(key);
    if (known !== undefined) return known;
    const parentPlies = new Set(tree.parents.get(key)!.map((p) => plyOf(p.from)));
    expect(parentPlies.size).toBe(1);
    const ply = [...parentPlies][0]! + 1;
    plies.set(key, ply);
    return ply;
  };
  return plyOf;
}

/** Probability of `uci` from `from` in a tree for `side`: 1 for your move, games / Σ games for the opponent's. */
function moveProbability(from: PositionKey, uci: string, side: Side): number {
  if (sideToMove(from) === side) return 1;
  const position = data.positions.get(from)!;
  const total = position.moves.reduce((sum, m) => sum + m.games, 0);
  return position.moves.find((m) => m.uci === uci)!.games / total;
}

describe('repertoire reach properties (§14)', () => {
  it('reach is the sum over parents of parent reach times move probability, and cards are above the goal', () => {
    fc.assert(
      fc.property(pickArb, settingsArb, (pick, settings) => {
        const { coverage } = settings;
        const rep = buildRepertoire(data, eco, [pick], none, settings);
        const tree = rep.sides[pick.side];
        expect(tree.reach.get(start)).toBe(1);
        for (const [key, reach] of tree.reach) {
          if (key === start) continue;
          const parents = tree.parents.get(key) ?? [];
          expect(parents.length).toBeGreaterThan(0);
          const sum = parents.reduce(
            (total, p) => total + tree.reach.get(p.from)! * moveProbability(p.from, p.uci, pick.side),
            0,
          );
          expect(Math.abs(reach - sum)).toBeLessThan(1e-9);
        }
        for (const card of rep.cards.values()) {
          expect(card.side).toBe(pick.side);
          expect(card.reach).toBeGreaterThanOrEqual(1 / coverage);
          expect(tree.reach.get(card.key)).toBe(card.reach);
        }
      }),
      { numRuns: 20 },
    );
  });

  it('no card is past the depth, and no reply is followed after a card with a stop (§4.2)', () => {
    fc.assert(
      fc.property(pickArb, settingsArb, (pick, settings) => {
        const rep = buildRepertoire(data, eco, [pick], none, settings);
        const tree = rep.sides[pick.side];
        const plyOf = pliesOf(tree);
        const stoppedAt = new Set<PositionKey>();
        for (const card of rep.cards.values()) {
          expect(moveNumber(card.ply)).toBeLessThanOrEqual(settings.depth);
          const to = after(card.key, card.accepted[0]!);
          // Your move's position is in the tree (your move carries the card's reach), at this ply
          // or, after a transposition, at an earlier one.
          expect(tree.reach.has(to)).toBe(true);
          expect(plyOf(to)).toBeLessThanOrEqual(card.ply + 1);
          // The move number of the move that first reached `to` (this one, unless `to` entered earlier).
          const n = moveNumber(plyOf(to) - 1);
          // 'advantage' exactly when the estimate on `to` stops; else the depth.
          const advantage = advantageAt(plyOf, tree, to, pick.side, settings);
          expect(card.stop).toBe(advantage ? 'advantage' : n >= settings.depth ? 'depth' : undefined);
          if (card.stop) stoppedAt.add(to);
        }
        for (const parents of tree.parents.values()) {
          for (const p of parents) expect(stoppedAt.has(p.from)).toBe(false);
        }
      }),
      { numRuns: 20 },
    );
  });

  it('every followed move into the next layer is a parent edge, and every other followed move falls below the goal', () => {
    fc.assert(
      fc.property(pickArb, settingsArb, (pick, settings) => {
        const { coverage } = settings;
        const rep = buildRepertoire(data, eco, [pick], none, settings);
        const tree = rep.sides[pick.side];
        const goal = 1 / coverage;

        const plyOf = pliesOf(tree);

        // The moves the scope follows from a tree position: your card's first accepted move; the
        // opponent's moves with games where Σ ≥ minGames (a Black pick follows only 1.e4 from the
        // start), except after your move where a stop applies: your `depth`-th move, or a position
        // whose practical estimate stops the line.
        const followed = (from: PositionKey, ply: number): { uci: string; to: PositionKey; probability: number }[] => {
          const position = data.positions.get(from);
          if (!position) return [];
          if (sideToMove(from) === pick.side) {
            const card = rep.cards.get(from);
            const move = card && position.moves.find((m) => m.uci === card.accepted[0]);
            return move ? [{ uci: move.uci, to: move.to, probability: 1 }] : [];
          }
          if (ply > 0) {
            if (moveNumber(ply - 1) >= settings.depth || advantageAt(plyOf, tree, from, pick.side, settings)) return [];
          }
          const total = position.moves.reduce((sum, m) => sum + m.games, 0);
          if (total < 50) return [];
          return position.moves
            .filter((m) => m.games > 0 && (pick.side === 'white' || from !== start || m.uci === 'e2e4'))
            .map((m) => ({ uci: m.uci, to: m.to, probability: m.games / total }));
        };

        const dropped = new Map<string, number>();
        for (const [from, reach] of tree.reach) {
          const ply = plyOf(from);
          if (ply >= 30) continue;
          for (const move of followed(from, ply)) {
            const targetPly = tree.reach.has(move.to) ? plyOf(move.to) : undefined;
            if (targetPly === ply + 1) {
              expect(tree.parents.get(move.to)).toContainEqual(expect.objectContaining({ from, uci: move.uci }));
            } else if (targetPly === undefined || targetPly > ply + 1) {
              const group = `${ply + 1} ${move.to}`;
              dropped.set(group, (dropped.get(group) ?? 0) + reach * move.probability);
            }
          }
        }
        for (const sum of dropped.values()) expect(sum).toBeLessThan(goal + 1e-12);
      }),
      { numRuns: 20 },
    );
  });
});
