import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { comparePages, SOURCE, titleKey, titleMoves, type WikibooksIndexFile } from '../scripts/wikibooks-titles';
import { keyAfterMoves, normaliseKey } from '../src/index';

/** The committed index (test-only: `core` itself never touches the disk). */
const index = JSON.parse(
  readFileSync(new URL('../../../data/wikibooks/index.json', import.meta.url), 'utf8'),
) as WikibooksIndexFile;

describe('titleMoves', () => {
  it('reads one move per segment, with or without a space after the number', () => {
    expect(titleMoves('Chess Opening Theory/1. e4/1...c5/2. Nf3')).toEqual(['e4', 'c5', 'Nf3']);
    expect(titleMoves('Chess Opening Theory/1.d4/1...d5')).toEqual(['d4', 'd5']);
  });

  it('strips + and #', () => {
    expect(titleMoves('Chess Opening Theory/1. f3/1...e5/2. g4/2...Qh4#')).toEqual(['f3', 'e5', 'g4', 'Qh4']);
    expect(titleMoves('Chess Opening Theory/1. e4/1...e5/2. Bc4/2...Nc6/3. Bxf7+')).toEqual(['e4', 'e5', 'Bc4', 'Nc6', 'Bxf7']);
  });

  it('is undefined for a title that is not a move order', () => {
    expect(titleMoves('Chess Opening Theory/ECO volume A')).toBeUndefined();
    expect(titleMoves('Chess Opening Theory')).toBeUndefined();
    expect(titleMoves('Another Book/1. e4')).toBeUndefined();
  });

  it('gives the replay error for a move that is not legal', () => {
    expect(titleKey('Chess Opening Theory/1. e5')).toEqual({ error: 'move 1 (e5): not a legal move in this position' });
  });
});

describe('the committed Wikibooks index', () => {
  it('has its source and build date', () => {
    expect(index.source).toBe(SOURCE);
    expect(index.built).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('has 2,670 pages at 2,667 distinct positions', () => {
    expect(index.pages).toHaveLength(2670);
    expect(new Set(index.pages.map((p) => p.key)).size).toBe(2667);
  });

  it('holds only titles, keys and lengths', () => {
    for (const page of index.pages) {
      expect(Object.keys(page).sort()).toEqual(['key', 'length', 'title']);
      expect(Number.isInteger(page.length) && page.length >= 0).toBe(true);
    }
  });

  it("keys every page by the replay of its title's moves, in normal form", () => {
    for (const page of index.pages) {
      const moves = titleMoves(page.title);
      expect(moves, page.title).toBeDefined();
      const replayed = keyAfterMoves(moves ?? []);
      expect(replayed.ok && replayed.value, page.title).toBe(page.key);
      const normal = normaliseKey(page.key);
      expect(normal.ok && normal.value, page.title).toBe(page.key);
    }
  });

  it("numbers each title's moves by ply: number = ply / 2 + 1, and \"...\" only on Black's moves", () => {
    for (const page of index.pages) {
      const segments = page.title.split('/').slice(1);
      for (const [ply, segment] of segments.entries()) {
        const match = /^(\d+)\.(\.\.)?/.exec(segment);
        expect(match, page.title).not.toBeNull();
        expect(Number(match?.[1]), `${page.title} at ply ${ply}`).toBe(Math.floor(ply / 2) + 1);
        expect(match?.[2] !== undefined, `${page.title} at ply ${ply}`).toBe(ply % 2 === 1);
      }
    }
  });

  it('is sorted by key, then title, with no title twice', () => {
    for (let i = 1; i < index.pages.length; i++) {
      expect(comparePages(index.pages[i - 1]!, index.pages[i]!), index.pages[i]!.title).toBeLessThan(0);
    }
  });
});
