import { readFileSync } from 'node:fs';

export interface KeyFixture {
  case: string;
  fen: string;
  key: string;
}

/** Golden FEN → key cases shared with the pipeline (repo root `fixtures/`). */
export const keyFixtures: KeyFixture[] = JSON.parse(
  readFileSync(new URL('../../../fixtures/position-keys.json', import.meta.url), 'utf8'),
);
