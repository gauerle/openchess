import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { Position } from 'chessops/chess';
import { makeFen } from 'chessops/fen';
import type { NormalMove } from 'chessops/types';
import { normaliseKey, positionKey } from '../src/index';
import { arbRandomGame, isQuietPieceMove, legalMoves, playAll } from './arbitraries';

describe('position key properties', () => {
  it('normalising twice changes nothing', () => {
    fc.assert(
      fc.property(arbRandomGame(), ({ positions }) => {
        for (const pos of positions) {
          const key = positionKey(pos);
          expect(normaliseKey(key)).toEqual({ ok: true, value: key });
          expect(normaliseKey(makeFen(pos.toSetup()))).toEqual({ ok: true, value: key });
        }
      }),
    );
  });

  it('transposed move orders give the same key', () => {
    // From a random position: piece moves m1, reply r, piece move m2 (m1 and m2 on different
    // squares, nothing captured). Playing m2, r, m1 instead must reach the same key.
    const arb = fc.tuple(arbRandomGame(), fc.nat(), fc.nat(), fc.nat(), fc.nat());
    fc.assert(
      fc.property(arb, ([{ positions }, at, i, j, k]) => {
        const start = positions[at % positions.length]!;
        const firsts = legalMoves(start).filter((m) => isQuietPieceMove(start, m));
        fc.pre(firsts.length > 0);
        const m1 = firsts[i % firsts.length]!;
        const afterM1 = playAll(start, [m1])!;
        const replies = legalMoves(afterM1).filter((m) => isQuietPieceMove(afterM1, m));
        fc.pre(replies.length > 0);
        const r = replies[j % replies.length]!;
        const afterR = playAll(afterM1, [r])!;
        const used = new Set([m1.from, m1.to]);
        const seconds = legalMoves(afterR).filter(
          (m) => isQuietPieceMove(afterR, m) && !used.has(m.from) && !used.has(m.to),
        );
        fc.pre(seconds.length > 0);
        const m2 = seconds[k % seconds.length]!;
        const orderA = playAll(start, [m1, r, m2])!;
        const orderB = playAll(start, [m2, r, m1]);
        fc.pre(orderB !== undefined);
        expect(positionKey(orderB!)).toBe(positionKey(orderA));
      }),
    );
  });

  it('a piece that goes out and back leaves the key unchanged', () => {
    // Move m and reply r go out and come back (4 plies): same position, different move counters.
    // Rooks are excluded: a rook leaving its corner loses a castling right, so the position differs.
    const reversible = (pos: Position, move: NormalMove) =>
      isQuietPieceMove(pos, move) && pos.board.getRole(move.from) !== 'rook';
    const arb = fc.tuple(arbRandomGame(), fc.nat(), fc.nat(), fc.nat());
    fc.assert(
      fc.property(arb, ([{ positions }, at, i, j]) => {
        const start = positions[at % positions.length]!;
        fc.pre(start.toSetup().epSquare === undefined); // the en passant right lapses after a ply
        const outs = legalMoves(start).filter((m) => reversible(start, m));
        fc.pre(outs.length > 0);
        const m = outs[i % outs.length]!;
        const afterM = playAll(start, [m])!;
        const replies = legalMoves(afterM).filter((r) => reversible(afterM, r));
        fc.pre(replies.length > 0);
        const r = replies[j % replies.length]!;
        const back = playAll(start, [m, r, { from: m.to, to: m.from }, { from: r.to, to: r.from }]);
        fc.pre(back !== undefined);
        expect(makeFen(back!.toSetup())).not.toBe(makeFen(start.toSetup()));
        expect(positionKey(back!)).toBe(positionKey(start));
      }),
    );
  });
});
