import fc from 'fast-check';
import { Chess, type Position } from 'chessops/chess';
import type { NormalMove, Role } from 'chessops/types';
import { makeUci, squareRank } from 'chessops/util';

const promotionRoles: Role[] = ['queen', 'rook', 'bishop', 'knight'];

/** Every legal move in `pos`, in a fixed order (sorted by UCI). */
export function legalMoves(pos: Position): NormalMove[] {
  const moves: NormalMove[] = [];
  for (const [from, dests] of pos.allDests()) {
    const isPawn = pos.board.getRole(from) === 'pawn';
    for (const to of dests) {
      const rank = squareRank(to);
      if (isPawn && (rank === 0 || rank === 7)) {
        for (const promotion of promotionRoles) moves.push({ from, to, promotion });
      } else {
        moves.push({ from, to });
      }
    }
  }
  return moves.sort((a, b) => (makeUci(a) < makeUci(b) ? -1 : makeUci(a) > makeUci(b) ? 1 : 0));
}

export interface RandomGame {
  moves: NormalMove[];
  /** Every position of the game: the start, then one after each ply. */
  positions: Position[];
  end: Position;
}

/** Moves after which the opponent has a legal en passant capture. */
function enPassantCreatingMoves(pos: Position, options: NormalMove[]): NormalMove[] {
  return options.filter((move) => {
    const after = pos.clone();
    after.play(move);
    return after.toSetup().epSquare !== undefined;
  });
}

/**
 * A random legal game from the start position, up to 60 plies, stopping early at game end.
 * About one ply in four prefers a move that gives the opponent a legal en passant capture,
 * because uniformly random games almost never reach one.
 */
export function arbRandomGame(): fc.Arbitrary<RandomGame> {
  const ply = fc.record({ choice: fc.nat(), seekEnPassant: fc.nat({ max: 3 }).map((n) => n === 0) });
  return fc.array(ply, { minLength: 1, maxLength: 60, size: 'max' }).map((plies) => {
    const pos = Chess.default();
    const moves: NormalMove[] = [];
    const positions: Position[] = [pos.clone()];
    for (const { choice, seekEnPassant } of plies) {
      if (pos.isEnd()) break;
      const all = legalMoves(pos);
      const preferred = seekEnPassant ? enPassantCreatingMoves(pos, all) : [];
      const options = preferred.length > 0 ? preferred : all;
      const move = options[choice % options.length]!;
      pos.play(move);
      moves.push(move);
      positions.push(pos.clone());
    }
    // Counterexamples print as the UCI moves of the game.
    return { moves, positions, end: pos, [fc.toStringMethod]: () => `game: ${moves.map(makeUci).join(' ')}` };
  });
}

/** A non-capture move by a knight, bishop, rook or queen (no pawn, king or castling move). */
export function isQuietPieceMove(pos: Position, move: NormalMove): boolean {
  const role = pos.board.getRole(move.from);
  return role !== undefined && role !== 'pawn' && role !== 'king' && !pos.board.occupied.has(move.to);
}

/** Plays `moves` from a copy of `pos`; undefined if any of them is illegal on its turn. */
export function playAll(pos: Position, moves: readonly NormalMove[]): Position | undefined {
  const after = pos.clone();
  for (const move of moves) {
    if (!after.isLegal(move)) return undefined;
    after.play(move);
  }
  return after;
}
