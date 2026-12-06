import { Chessground } from '@lichess-org/chessground';
import type { Api } from '@lichess-org/chessground/api';
import type { DrawShape } from '@lichess-org/chessground/draw';
import type { Color, Dests, Key } from '@lichess-org/chessground/types';
import { useEffect, useRef } from 'react';
import '@lichess-org/chessground/assets/chessground.base.css';
import '@lichess-org/chessground/assets/chessground.brown.css';
import '@lichess-org/chessground/assets/chessground.cburnett.css';

/** Moves you can make on the board. */
export interface BoardPlay {
  /** The side you move; `undefined` while no move is expected. */
  color?: Color;
  /** Legal moves from each square. */
  dests: Dests;
  onMove: (orig: Key, dest: Key) => void;
}

interface BoardProps {
  fen: string;
  orientation?: Color;
  lastMove?: [Key, Key];
  /** An arrow from the first square to the second. */
  arrow?: [Key, Key];
  /**
   * Makes the board playable. Read once, when the board is created: a board made without it stays
   * view-only (chessground binds its events only at creation).
   */
  play?: BoardPlay;
  /** Changing it puts the board back on `fen`, e.g. after a move that was not taken. */
  version?: number;
}

/** A chessground board: view-only, or playable with `play`. */
export function Board({ fen, orientation = 'white', lastMove, arrow, play, version }: BoardProps) {
  const element = useRef<HTMLDivElement>(null);
  const api = useRef<Api>(undefined);
  const onMove = useRef(play?.onMove);
  onMove.current = play?.onMove;
  const playable = useRef(play !== undefined);

  useEffect(() => {
    if (!element.current) return;
    api.current = Chessground(element.current, {
      viewOnly: !playable.current,
      coordinates: true,
      movable: { free: false, showDests: true, events: { after: (orig, dest) => onMove.current?.(orig, dest) } },
      premovable: { enabled: false },
      draggable: { showGhost: true },
    });
    return () => {
      api.current?.destroy();
      api.current = undefined;
    };
  }, []);

  const color = play?.color;
  const dests = play?.dests;
  useEffect(() => {
    const shapes: DrawShape[] = arrow ? [{ orig: arrow[0], dest: arrow[1], brush: 'green' }] : [];
    api.current?.set({
      fen,
      orientation,
      lastMove,
      ...(playable.current
        ? { turnColor: color ?? orientation, movable: { color, dests: dests ?? new Map() } }
        : {}),
      drawable: { autoShapes: shapes },
    });
  }, [fen, orientation, lastMove, arrow, color, dests, version]);

  return <div ref={element} className="aspect-square w-full max-w-[480px]" />;
}
