import { describe, expect, it } from 'vitest';
import { searchEco } from '../src/index';
import { loadVendoredEco } from './eco-data';

const lines = loadVendoredEco();

describe('searchEco', () => {
  it('puts the shortest line whose name starts with the query first', () => {
    const [first] = searchEco(lines, 'sicilian');
    expect(first).toMatchObject({ eco: 'B20', name: 'Sicilian Defense' });
  });
});

describe('searchEco matching', () => {
  it('ignores accents in names', () => {
    const results = searchEco(lines, 'grunfeld');
    expect(results.length).toBeGreaterThan(0);
    expect(results.every((l) => l.name.includes('Grünfeld'))).toBe(true);
  });

  it.each([
    ['kings gambit', "King's Gambit"],
    ["king's gambit", "King's Gambit"],
    ['caro kann', 'Caro-Kann Defense'],
    ['nimzo indian', 'Nimzo-Indian Defense'],
    ['Queen’s Gambit', "Queen's Gambit"],
  ])('ignores apostrophes and hyphens: %s finds %s', (query, name) => {
    expect(searchEco(lines, query).map((l) => l.name)).toContain(name);
  });

  it('ignores case and surrounding spaces', () => {
    expect(searchEco(lines, '  SICILIAN ')).toEqual(searchEco(lines, 'sicilian'));
  });

  it('returns nothing for an empty query', () => {
    expect(searchEco(lines, '   ')).toEqual([]);
  });
});

describe('searchEco by code', () => {
  it('searches names, not codes, for a query that is not an uppercase code', () => {
    for (const query of ['e4', 'c4', 'b2']) {
      const byName = lines.filter((l) => l.name.toLowerCase().includes(query));
      expect(new Set(searchEco(lines, query))).toEqual(new Set(byName));
    }
    const results = searchEco(lines, 'e');
    expect(results.length).toBeGreaterThan(0);
    expect(results.every((l) => l.name.toLowerCase().includes('e'))).toBe(true);
    expect(results.filter((l) => l.eco.startsWith('E') && !l.name.toLowerCase().includes('e'))).toEqual([]);
  });

  it('finds only lines whose ECO code starts with the query', () => {
    const results = searchEco(lines, 'B2');
    expect(results.length).toBeGreaterThan(0);
    expect(results.every((l) => l.eco.startsWith('B2'))).toBe(true);
    expect(results).toHaveLength(lines.filter((l) => l.eco.startsWith('B2')).length);
  });

  it('puts code matches before name matches', () => {
    const lineA = { eco: 'C00', name: 'Alpha c00 line', pgn: '1. e4', sans: ['e4'], source: { file: 't', line: 2 } };
    const lineB = { eco: 'C00', name: 'Beta', pgn: '1. e4 e6 2. d4', sans: ['e4', 'e6', 'd4'], source: { file: 't', line: 3 } };
    const lineC = { eco: 'A00', name: 'C00 gamma', pgn: '1. a3', sans: ['a3'], source: { file: 't', line: 4 } };
    expect(searchEco([lineA, lineC, lineB], 'C00').map((l) => l.name)).toEqual(['Alpha c00 line', 'Beta', 'C00 gamma']);
  });

  it('keeps at most limit results', () => {
    expect(searchEco(lines, 'B2', 5)).toHaveLength(5);
  });
});

describe('searchEco ranking', () => {
  it('puts names starting with the query before names containing it, then fewer moves', () => {
    const line = (name: string, sans: string[]) => ({ eco: 'A00', name, pgn: '', sans, source: { file: 't', line: 2 } });
    const results = searchEco(
      [line('Old Trap', ['e4', 'e5']), line('Trap Line', ['e4', 'e5', 'Nf3']), line('Trap', ['e4', 'e5', 'Nf3', 'Nc6'])],
      'trap',
    );
    expect(results.map((l) => l.name)).toEqual(['Trap Line', 'Trap', 'Old Trap']);
  });
});
