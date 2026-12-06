import { Chessground } from '@lichess-org/chessground';
import type { Api } from '@lichess-org/chessground/api';
import type { Color, Key } from '@lichess-org/chessground/types';
import { useEffect, useRef } from 'react';
import '@lichess-org/chessground/assets/chessground.base.css';
import '@lichess-org/chessground/assets/chessground.brown.css';
import '@lichess-org/chessground/assets/chessground.cburnett.css';

interface BoardProps {
  fen: string;
  orientation?: Color;
  lastMove?: [Key, Key];
}

/** A view-only chessground board. */
export function Board({ fen, orientation = 'white', lastMove }: BoardProps) {
  const element = useRef<HTMLDivElement>(null);
  const api = useRef<Api>(undefined);

  useEffect(() => {
    if (!element.current) return;
    api.current = Chessground(element.current, { viewOnly: true, coordinates: true });
    return () => {
      api.current?.destroy();
      api.current = undefined;
    };
  }, []);

  useEffect(() => {
    api.current?.set({ fen, orientation, lastMove });
  }, [fen, orientation, lastMove]);

  return <div ref={element} className="aspect-square w-full max-w-[480px]" />;
}
