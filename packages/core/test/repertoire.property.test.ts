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
});
