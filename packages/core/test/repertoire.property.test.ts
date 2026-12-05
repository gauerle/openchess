import { beforeAll, describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { Chess } from 'chessops/chess';
import {
  buildEcoGraph,
  buildRepertoire,
  positionKey,
  sideToMove,
  type AcceptedEntry,
  type EcoGraph,
  type OpeningData,
  type Pick,
  type PositionKey,
  type Side,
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
beforeAll(() => {
  data = loadBundleData();
  const graph = buildEcoGraph(loadVendoredEco());
  if (!graph.ok) throw new Error(JSON.stringify(graph.error));
  eco = graph.value;
});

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
      fc.property(fc.constantFrom(...picks), fc.integer({ min: 20, max: 500 }), (pick, coverage) => {
        const rep = buildRepertoire(data, eco, [pick], none, { coverage, minGames: 50 });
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

  it('every followed move into the next layer is a parent edge, and every other followed move falls below the goal', () => {
    fc.assert(
      fc.property(fc.constantFrom(...picks), fc.integer({ min: 20, max: 500 }), (pick, coverage) => {
        const rep = buildRepertoire(data, eco, [pick], none, { coverage, minGames: 50 });
        const tree = rep.sides[pick.side];
        const goal = 1 / coverage;

        // Ply of each tree position from its parents; all parents of a position sit one layer above it.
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

        // The moves the scope follows from a tree position: your card's first accepted move; the
        // opponent's moves with games where Σ ≥ minGames (a Black pick follows only 1.e4 from the start).
        const followed = (from: PositionKey): { uci: string; to: PositionKey; probability: number }[] => {
          const position = data.positions.get(from);
          if (!position) return [];
          if (sideToMove(from) === pick.side) {
            const card = rep.cards.get(from);
            const move = card && position.moves.find((m) => m.uci === card.accepted[0]);
            return move ? [{ uci: move.uci, to: move.to, probability: 1 }] : [];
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
          for (const move of followed(from)) {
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
