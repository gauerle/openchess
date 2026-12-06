import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import {
  buildEcoGraph,
  buildRepertoire,
  isDue,
  keyAfterMoves,
  openingDataFromRows,
  replay,
  splitLessons,
  type CardState,
  type LogEntry,
  type MoveRow,
  type OpeningData,
  type Pick,
  type PositionKey,
  type PositionRow,
} from '@opening-trainer/core';
import initSqlJs from 'sql.js';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { db, type StoredAccepted } from './data/db';
import { DrillWriter } from './data/drill-writer';
import { loadBundle } from './data/bundle';
import { loadEco, type EcoData } from './data/eco';
import { buildView } from './data/repertoire-store';
import { EvaluationChecks } from './evaluation-checks';
import { createEvaluator, type SourcedEvaluation } from './services/evals';
import { createEngine } from './services/stockfish';
import { explainPosition, missExplanations, parseIndex, type WikibooksIndex } from './services/wikibooks';
import { defaultSettings, repertoireSettings, type Settings } from './data/settings';
import {
  DrillSession,
  dueInText,
  moveText,
  nextDueAt,
  revealText,
  sessionSettings,
  sourceLabel,
  todayCounts,
  type DrillInput,
  type Write,
} from './drill';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
/** Local days start at 07:00 UTC (04:00 at UTC−3). */
const OFFSET = 7 * HOUR;
const T0 = Date.UTC(2026, 11, 6, 12, 0, 0);

function key(sans: string[]): PositionKey {
  const result = keyAfterMoves(sans);
  if (!result.ok) throw new Error(`illegal line ${sans.join(' ')}`);
  return result.value;
}

/** Answers every prompt: the shown move for an introduction, else the first accepted move. */
function answerAll(
  session: DrillSession,
  at: () => number,
  input: DrillInput,
  writes: Write[] = [],
  lineEnds: { why: string; next?: string }[] = [],
): Write[] {
  for (let i = 0; i < 500; i++) {
    const view = session.view;
    if (view.status === 'finished') return writes;
    if (view.status === 'line-ends' || view.status === 'misses') {
      if (view.lineEnds) lineEnds.push(view.lineEnds);
      writes.push(...session.continue(at()));
      continue;
    }
    const prompt = view.prompt;
    if (!prompt) throw new Error('no prompt');
    const uci = prompt.show?.uci ?? input.rep.cards.get(prompt.key)?.accepted[0];
    if (!uci) throw new Error(`no move at ${prompt.key}`);
    const before = prompt.seq;
    writes.push(...session.move(uci, at()));
    const after = session.view;
    if (after.status === 'running' && after.prompt?.seq === before) throw new Error(`the move ${uci} was not taken`);
  }
  throw new Error('the session did not end');
}

const fromCloud = (cp: number): SourcedEvaluation => ({ evaluation: { cp, depth: 40 }, source: 'cloud' });
const fromStockfish = (cp: number): SourcedEvaluation => ({ evaluation: { cp, depth: 16 }, source: 'stockfish' });

const logs = (writes: Write[]): LogEntry[] => writes.flatMap((w) => (w.kind === 'log' ? [w.entry] : []));

/** A move whose evaluations are not all in the bundle waits for them; here none come (offline). */
function missOffline(session: DrillSession, uci: string, at: number): Write[] {
  expect(session.move(uci, at)).toEqual([]);
  const request = session.evaluationRequest;
  if (!request) throw new Error(`the move ${uci} does not wait for evaluations`);
  return session.evaluated(request.id, new Map(), at);
}

describe('formatting', () => {
  it('numbers moves by ply', () => {
    expect(moveText(0, 'e4')).toBe('1.e4');
    expect(moveText(1, 'c5')).toBe('1…c5');
    expect(moveText(4, 'Bc4')).toBe('3.Bc4');
  });

  it('says when the next card is due', () => {
    expect(dueInText(0)).toBe('Next card due now');
    expect(dueInText(10 * MIN)).toBe('Next card due in 10 min');
    expect(dueInText(9 * MIN + 1)).toBe('Next card due in 10 min');
    expect(dueInText(59 * MIN)).toBe('Next card due in 59 min');
    expect(dueInText(7 * HOUR + 10 * MIN)).toBe('Next card due in 7 h');
    expect(dueInText(3 * DAY)).toBe('Next card due in 3 days');
  });
});

describe('nextDueAt', () => {
  const s = sessionSettings(defaultSettings, OFFSET);
  const card = key(['e4']);
  const intro: LogEntry = { v: 1, ts: T0, cardKey: card, move: 'c7c5', grade: null, assisted: true, flags: ['introduced'], source: 'drill' };
  const graded = (ts: number, grade: 'good' | 'again'): LogEntry => ({ ...intro, ts, grade, assisted: false, flags: [] });
  const stateAfter = (log: LogEntry[]): CardState => replay(log, s).get(card)!;

  it('is now for a card never graded', () => {
    expect(nextDueAt(stateAfter([intro]), T0, s)).toBe(T0);
  });

  it('is the end of the learning step', () => {
    // A new card graded Good goes to the 10-minute step.
    expect(nextDueAt(stateAfter([intro, graded(T0, 'good')]), T0 + MIN, s)).toBe(T0 + 10 * MIN);
  });

  it('is the start of a local day for a card in review', () => {
    const log = [intro, graded(T0, 'good'), graded(T0 + 10 * MIN, 'good')];
    const state = stateAfter(log);
    const at = nextDueAt(state, T0 + 11 * MIN, s)!;
    expect((at - OFFSET) % DAY).toBe(0);
    expect(at).toBeGreaterThan(T0);
  });

  it('finds the first local day the card is due on, however long the interval', () => {
    // Good reviews each time the card falls due: the interval grows to months.
    const log = [intro, graded(T0, 'good'), graded(T0 + 10 * MIN, 'good')];
    for (let i = 0; i < 8; i++) {
      const at = nextDueAt(stateAfter(log), log.at(-1)!.ts + MIN, s)!;
      log.push(graded(at + HOUR, 'good'));
    }
    const state = stateAfter(log);
    const from = log.at(-1)!.ts + MIN;
    const at = nextDueAt(state, from, s)!;
    // The first local day start, scanned one day at a time, at which the card is due.
    let day = from - ((from - OFFSET) % DAY) + DAY;
    while (!isDue(state, day, s)) day += DAY;
    expect(at).toBe(day);
    expect(at - from).toBeGreaterThan(60 * DAY);
  });
});

describe('a session on a small line (White: 1.e4 e5 2.Nf3 Nc6 3.Bc4)', () => {
  const line = ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4'];
  const k = (n: number) => key(line.slice(0, n));
  const afterBc4 = key(['e4', 'e5', 'Bc4']);
  const offLine = key(['e4', 'e5', 'Bc4', 'Nc6']);
  const afterNc3 = key(['e4', 'e5', 'Nc3']);
  const positions: PositionRow[] = [
    [k(0), 1000, 30, null, 30],
    [k(1), 1000, 30, null, 30],
    [k(2), 1000, 40, null, 30],
    [k(3), 1000, 35, null, 30],
    [k(4), 1000, 35, null, 30],
    [k(5), 1000, 30, null, 30],
    [afterBc4, 1000, 30, null, 30],
    [offLine, 600, 30, null, 30],
    [afterNc3, 1000, 25, null, 30],
  ];
  const move = (from: PositionKey, uci: string, san: string, to: PositionKey, games: number): MoveRow => [
    from,
    uci,
    san,
    to,
    games,
    Math.round(games * 0.4),
    Math.round(games * 0.2),
    games - Math.round(games * 0.4) - Math.round(games * 0.2),
  ];
  const moves: MoveRow[] = [
    move(k(0), 'e2e4', 'e4', k(1), 1000),
    move(k(1), 'e7e5', 'e5', k(2), 1000),
    move(k(2), 'g1f3', 'Nf3', k(3), 900),
    move(k(2), 'f1c4', 'Bc4', afterBc4, 100),
    move(k(3), 'b8c6', 'Nc6', k(4), 1000),
    move(k(4), 'f1c4', 'Bc4', k(5), 1000),
    move(afterBc4, 'b8c6', 'Nc6', offLine, 600),
    move(afterBc4, 'g8f6', 'Nf6', key(['e4', 'e5', 'Bc4', 'Nf6']), 400),
    move(afterNc3, 'g8f6', 'Nf6', key(['e4', 'e5', 'Nc3', 'Nf6']), 600),
    move(afterNc3, 'b8c6', 'Nc6', key(['e4', 'e5', 'Nc3', 'Nc6']), 400),
  ];
  // No rating band in the meta: no practical model, so only checkmate stops a line at advantage.
  const data: OpeningData = openingDataFromRows([['time_control', 'rapid']], positions, moves);
  const noNames = (() => {
    const built = buildEcoGraph([]);
    if (!built.ok) throw new Error('empty ECO graph');
    return built.value;
  })();
  const pick: Pick = { id: 1, side: 'white', eco: 'C50', name: 'Line 1', sans: line };
  const settings: Settings = defaultSettings;

  function input(log: LogEntry[] = [], accepted = new Map<PositionKey, StoredAccepted>(), d: OpeningData = data): DrillInput {
    const rep = buildRepertoire(d, noNames, [pick], accepted, repertoireSettings(settings));
    const lessons = splitLessons(rep, () => undefined, settings.lessonLength);
    return { data: d, rep, lessons, picks: [pick], accepted, settings, log, dayStartOffset: OFFSET };
  }

  it('introduces a lesson move by move, then quizzes it, writing the log and the accepted moves', () => {
    const inp = input();
    expect([...inp.rep.cards.keys()]).toEqual([k(0), k(2), k(4)]);
    let t = T0;
    const session = new DrillSession(inp, t);
    const first = session.view;
    expect(first.prompt).toMatchObject({ key: k(0), mode: 'new', name: 'Starting position', show: { uci: 'e2e4', text: '1.e4' } });
    // No ECO names here: the lesson is named by its first card, the start position.
    expect(first.info).toEqual({
      lesson: 'Starting position',
      reach: 'Reached in every game (from game data)',
      reason: 'From the line you picked: Line 1',
    });
    expect(first.board).toMatchObject({ fen: k(0), orientation: 'white', arrow: ['e2', 'e4'] });
    expect(first.left).toBe(6);

    // A move other than the shown one is not taken: nothing is written and the board is put back.
    expect(session.move('d2d4', ++t)).toEqual([]);
    expect(session.view.board).toMatchObject({ fen: k(0), version: first.board.version + 1 });

    const writes = session.move('e2e4', ++t);
    expect(writes).toEqual([
      { kind: 'log', entry: { v: 1, ts: t, cardKey: k(0), move: 'e2e4', grade: null, assisted: true, flags: ['introduced'], source: 'drill' } },
      { kind: 'accepted', key: k(0), moves: ['e2e4'], ts: t },
    ]);
    // The reply plays itself and the next card is shown.
    expect(session.view.board).toMatchObject({ fen: k(2), lastMove: ['e7', 'e5'] });
    expect(session.view.prompt).toMatchObject({ key: k(2), mode: 'new', show: { uci: 'g1f3', text: '2.Nf3' } });

    session.move('g1f3', ++t);
    session.move('f1c4', ++t);
    // The lesson's line ends after 3.Bc4: no reply in the data.
    expect(session.view).toMatchObject({
      status: 'line-ends',
      lineEnds: { why: 'Line ends: no reply above your goal (from game data)' },
    });
    expect(session.view.prompt).toBeUndefined();
    session.continue(++t);
    expect(session.view.prompt).toMatchObject({ key: k(0), mode: 'due' });
    expect(session.view.prompt?.show).toBeUndefined();

    const quiz = answerAll(session, () => ++t, inp);
    expect(logs(quiz).map((e) => [e.cardKey, e.grade, e.flags])).toEqual([
      [k(0), 'good', []],
      [k(2), 'good', []],
      [k(4), 'good', []],
    ]);
    expect(session.view.summary).toEqual({ reviewed: 0, learned: 3, failed: 0, nextDue: 'Next card due in 10 min' });
  });

  it('explains the position after the move shown at an introduction, and the board where the line ends', () => {
    const inp = input();
    let t = T0;
    const session = new DrillSession(inp, t);
    expect(session.view.prompt?.show?.uci).toBe('e2e4');
    expect(session.view.explain).toEqual({ path: [k(0), k(1)] });
    session.move('e2e4', ++t);
    expect(session.view.explain).toEqual({ path: [k(0), k(1), k(2), k(3)] });
    session.move('g1f3', ++t);
    session.move('f1c4', ++t);
    expect(session.view.status).toBe('line-ends');
    expect(session.view.explain).toEqual({ path: [k(0), k(1), k(2), k(3), k(4), k(5)] });
    // The quiz asks for your own moves.
    session.continue(++t);
    expect(session.view.prompt).toMatchObject({ key: k(0), mode: 'due' });
    expect(session.view.explain).toBeUndefined();
  });

  it('shows no excerpt or game-data line in a review until the item has ended, then both moves of the miss (DIRECTIVES 1.10, 1.12)', () => {
    const page = (title: string, at: PositionKey) => ({ title, key: at, length: 1000 });
    const afterD4 = key(['e4', 'e5', 'd4']);
    // Two indexes: one where the position after your move has no page, one where it has.
    const noPage: WikibooksIndex = { source: 's', built: '2026-12-06', pages: [page('Chess Opening Theory/1. e4/1...e5', k(2))] };
    const withPage: WikibooksIndex = {
      ...noPage,
      pages: [...noPage.pages, page('Chess Opening Theory/1. e4/1...e5/2. Nf3', k(3)), page('Chess Opening Theory/1. e4/1...e5/2. d4', afterD4)],
    };
    const log = learnedLog();
    let t = T0 + 10 * DAY;
    const inp = input(log);
    const session = new DrillSession(inp, t);
    const nothing = () => {
      expect(session.view.explain).toBeUndefined();
      expect(session.view.misses).toBeUndefined();
    };
    expect(session.view.prompt).toMatchObject({ key: k(0), mode: 'due' });
    nothing();
    session.move('e2e4', ++t);
    expect(session.view.prompt).toMatchObject({ key: k(2), mode: 'due' });
    nothing();

    // A miss: nothing while it waits for evaluations, at the slip offer and back on the card.
    expect(session.move('d2d4', ++t)).toEqual([]);
    expect(session.view).toMatchObject({ checking: true });
    nothing();
    session.evaluated(session.evaluationRequest?.id ?? -1, new Map(), t);
    expect(session.view.slip).toEqual({ played: 'd4' });
    nothing();
    session.answer(true, ++t);
    expect(session.view.prompt).toMatchObject({ key: k(2), mode: 'due' });
    nothing();

    // A second miss after a slip fails the card and reveals the answer: still nothing.
    expect(session.move('d2d4', ++t)).toEqual([]);
    session.evaluated(session.evaluationRequest?.id ?? -1, new Map(), t);
    expect(session.view.slip).toBeUndefined();
    expect(session.view.reveal).toEqual({ moves: ['Nf3'], sound: false });
    nothing();
    session.move('g1f3', ++t);
    expect(session.view.prompt).toMatchObject({ key: k(4), mode: 'due' });
    nothing();

    // The item ends: the miss, your move first, then the move you played.
    session.move('f1c4', ++t);
    expect(session.view.status).toBe('misses');
    const [miss] = session.view.misses ?? [];
    expect(miss).toEqual({
      yours: { text: 'Your move 2.Nf3', path: [k(0), k(1), k(2), k(3)] },
      played: { text: 'You played 2.d4', path: [k(0), k(1), k(2), afterD4] },
    });
    const yours = miss?.yours.path ?? [];
    const played = miss?.played.path ?? [];
    // No page after either move: the nearest page is the same for both, so only yours is shown.
    expect(missExplanations(noPage, inp.data, yours, played)).toEqual({
      yours: { kind: 'none', nearest: noPage.pages[0], gameData: 'Next move at your level: 2…Nc6 in 100% of 1,000 games (from game data)' },
    });
    expect(missExplanations(withPage, inp.data, yours, played)).toEqual({
      yours: { kind: 'page', page: withPage.pages[1], gameData: 'Next move at your level: 2…Nc6 in 100% of 1,000 games (from game data)' },
      played: { kind: 'page', page: withPage.pages[2] },
    });
  });

  it('a miss at the first card of a three-card item shows nothing until the third is answered', () => {
    const log = learnedLog();
    let t = T0 + 10 * DAY;
    const session = new DrillSession(input(log), t);
    expect(session.view.prompt).toMatchObject({ key: k(0), mode: 'due' });
    missOffline(session, 'a2a3', ++t);
    session.answer(false, ++t);
    expect(session.view.misses).toBeUndefined();
    session.move('e2e4', ++t);
    expect(session.view.prompt).toMatchObject({ key: k(2), mode: 'due' });
    expect(session.view.misses).toBeUndefined();
    expect(session.view.explain).toBeUndefined();
    session.move('g1f3', ++t);
    expect(session.view.prompt).toMatchObject({ key: k(4), mode: 'due' });
    expect(session.view.misses).toBeUndefined();
    expect(session.view.explain).toBeUndefined();
    session.move('f1c4', ++t);
    expect(session.view.status).toBe('misses');
    expect(session.view.misses?.map((m) => [m.yours.text, m.played.text])).toEqual([['Your move 1.e4', 'You played 1.a3']]);
  });

  it('a slip retry answered right is not a miss', () => {
    const log = learnedLog();
    let t = T0 + 10 * DAY;
    const session = new DrillSession(input(log), t);
    session.move('e2e4', ++t);
    missOffline(session, 'd2d4', ++t);
    session.answer(true, ++t);
    session.move('g1f3', ++t);
    session.move('f1c4', ++t);
    expect(session.view.status).toBe('finished');
    expect(session.view.misses).toBeUndefined();
  });

  it('a stopped session still shows the misses of its item', () => {
    const log = learnedLog();
    let t = T0 + 10 * DAY;
    const session = new DrillSession(input(log), t);
    missOffline(session, 'a2a3', ++t);
    session.answer(false, ++t);
    session.stop();
    expect(session.view.status).toBe('error');
    expect(session.view.misses?.map((m) => m.played.text)).toEqual(['You played 1.a3']);
  });

  it('keeps the card states equal to a replay of the log', () => {
    const inp = input();
    let t = T0;
    const session = new DrillSession(inp, t);
    const log = logs(answerAll(session, () => (t += 3000), inp));
    expect(session.cardStates).toEqual(replay(log, sessionSettings(settings, OFFSET)));
  });

  it('keeps a move you chose yourself as your choice when it is introduced', () => {
    const accepted = new Map<PositionKey, StoredAccepted>([[k(2), { key: k(2), moves: ['g1f3'], source: 'edited', ts: T0 - DAY }]]);
    const inp = input([], accepted);
    let t = T0;
    const writes = answerAll(new DrillSession(inp, t), () => ++t, inp);
    expect(writes.filter((w) => w.kind === 'accepted').map((w) => w.kind === 'accepted' && w.key)).toEqual([k(0), k(4)]);
  });

  /** A log where all three cards were learned a day ago and are due again at T0 + 10 days. */
  function learnedLog(): LogEntry[] {
    const inp = input();
    let t = T0 - DAY;
    const first = logs(answerAll(new DrillSession(inp, t), () => ++t, inp));
    t += 10 * MIN;
    const second = logs(answerAll(new DrillSession(input(first), t), () => ++t, input(first)));
    return [...first, ...second];
  }

  it('introduces the move you chose instead of the picked one, and keeps it your choice', () => {
    // 2.Bc4 chosen in the line builder at the card after 1.e4 e5 (the pick plays 2.Nf3).
    const accepted = new Map<PositionKey, StoredAccepted>([[k(2), { key: k(2), moves: ['f1c4'], source: 'edited', ts: T0 - DAY }]]);
    const inp = input([], accepted);
    expect([...inp.rep.cards.keys()]).toEqual([k(0), k(2)]);
    let t = T0;
    const session = new DrillSession(inp, t);
    const writes = session.move('e2e4', ++t);
    expect(session.view.prompt).toMatchObject({ key: k(2), mode: 'new', show: { uci: 'f1c4', text: '2.Bc4' } });
    expect(session.view.info?.reason).toBe('Your choice');
    writes.push(...session.move('f1c4', ++t));
    writes.push(...answerAll(session, () => ++t, inp));
    expect(writes.filter((w) => w.kind === 'accepted').map((w) => w.kind === 'accepted' && w.key)).toEqual([k(0)]);
    expect(logs(writes).filter((e) => e.cardKey === k(2)).map((e) => [e.move, e.grade])).toEqual([
      ['f1c4', null],
      ['f1c4', 'good'],
    ]);
  });

  it('a learned card whose move you change keeps its key and history, and takes only the new move (Review Focus 5)', () => {
    const log = learnedLog();
    const before = replay(log, sessionSettings(settings, OFFSET)).get(k(2));
    expect(before).toBeDefined();
    // 2.Nf3 learned, then changed to 2.Bc4 a minute before the session: the card after 1.e4 e5 is
    // the same position, so the same card; the card after 2.Nf3 Nc6 is no longer in the
    // repertoire (its log stays).
    let t = T0 + 10 * DAY;
    const accepted = new Map<PositionKey, StoredAccepted>([[k(2), { key: k(2), moves: ['f1c4'], source: 'edited', ts: t - MIN }]]);
    const inp = input(log, accepted);
    expect(inp.rep.cards.has(k(4))).toBe(false);
    const session = new DrillSession(inp, t);

    // Shown once with its new move (DIRECTIVES 1.16 §4.2), as a lesson step: assisted, the
    // Wikibooks panel after the move, logged with the shown flag; the accepted move stays your choice.
    expect(session.view.prompt).toMatchObject({ key: k(2), mode: 'new', show: { uci: 'f1c4', text: '2.Bc4' } });
    expect(session.view.board).toMatchObject({ fen: k(2), arrow: ['f1', 'c4'] });
    expect(session.view.info?.reason).toBe('Your choice');
    expect(session.view.explain).toEqual({ path: [k(0), k(1), k(2), afterBc4] });
    // The old move is not taken here.
    expect(session.move('g1f3', ++t)).toEqual([]);
    const shown = session.move('f1c4', ++t);
    expect(shown).toEqual([
      { kind: 'log', entry: { v: 1, ts: t, cardKey: k(2), move: 'f1c4', grade: null, assisted: true, flags: ['shown'], source: 'drill' } },
    ]);
    // The schedule is kept.
    expect(session.cardStates.get(k(2))).toEqual(before);

    // Then the reviews: the card just shown is not asked again in this session (DIRECTIVES 1.17),
    // it plays itself on the line of the card before it.
    expect(session.view.prompt).toMatchObject({ key: k(0), mode: 'due' });
    const rest = [...session.move('e2e4', ++t), ...answerAll(session, () => ++t, inp)];
    expect(logs(rest).map((e) => e.cardKey)).toEqual([k(0)]);
    // A shown card is no new card, and no review.
    expect(session.view.summary).toMatchObject({ learned: 0, reviewed: 1 });
    expect(session.cardStates.get(k(2))).toEqual(before);

    // The next session does not show it again, and asks it: it stayed due.
    const later = [...log, ...logs(shown), ...logs(rest)];
    const inp2 = input(later, accepted);
    const next = new DrillSession(inp2, ++t);
    // 1.e4 was just reviewed: it plays itself.
    expect(next.view.prompt).toMatchObject({ key: k(2), mode: 'due' });

    // The old move is not accepted any more.
    expect(next.move('g1f3', ++t)).toEqual([]);
    expect(next.view.slip).toEqual({ played: 'Nf3' });
    next.answer(true, ++t);
    const writes = next.move('f1c4', ++t);
    expect(logs(writes)).toEqual([
      { v: 1, ts: t, cardKey: k(2), move: 'f1c4', grade: 'hard', assisted: false, flags: ['slip'], source: 'drill' },
    ]);
    expect(writes.some((w) => w.kind === 'accepted')).toBe(false);
    // The review continues the card's history: one more review on the state it had.
    expect(next.cardStates.get(k(2))).toMatchObject({ introducedAt: before?.introducedAt, fsrs: { reps: (before?.fsrs?.reps ?? 0) + 1 } });
    expect(before?.fsrs?.reps).toBeGreaterThan(0);
  });

  it('a card shown after an edit is not asked again in the session, not even as a learning step (DIRECTIVES 1.17)', () => {
    const e = (ts: number, cardKey: PositionKey, move: string, grade: LogEntry['grade']): LogEntry => ({
      v: 1, ts, cardKey, move, grade, assisted: grade === null, flags: grade === null ? ['introduced'] : [], source: 'drill',
    });
    // Both cards in their 10-minute learning step, due at T0 + 11 min; 2.Nf3 then changed to 2.Bc4.
    const log = [e(T0, k(0), 'e2e4', null), e(T0, k(2), 'g1f3', null), e(T0 + MIN, k(0), 'e2e4', 'good'), e(T0 + MIN, k(2), 'g1f3', 'good')];
    const accepted = new Map<PositionKey, StoredAccepted>([[k(2), { key: k(2), moves: ['f1c4'], source: 'edited', ts: T0 + 2 * MIN }]]);
    const inp = input(log, accepted);
    let t = T0 + 20 * MIN;
    const session = new DrillSession(inp, t);
    expect(session.view.prompt).toMatchObject({ key: k(2), mode: 'new' });
    const writes = answerAll(session, () => ++t, inp);
    expect(logs(writes).map((x) => [x.cardKey, x.grade, x.flags])).toEqual([
      [k(2), null, ['shown']],
      [k(0), 'good', []],
    ]);
    expect(session.view.status).toBe('finished');
  });

  it('a sound other order whose most played reply leads back asks for the move you skipped', () => {
    const inp = input();
    let t = T0;
    const session = new DrillSession(inp, t);
    // Introduce the lesson, then start the quiz.
    session.move('e2e4', ++t);
    session.move('g1f3', ++t);
    session.move('f1c4', ++t);
    session.continue(++t);
    expect(session.move('e2e4', ++t)).toHaveLength(1);
    // 2.Bc4 instead of 2.Nf3: sound by the bundle (+0.3 against +0.4 before the move).
    expect(session.move('f1c4', ++t)).toEqual([]);
    const view = session.view;
    expect(view.order).toEqual([
      'After 2…Nc6 (60% at your level) you are back in your line (from game data)',
      'After 2…Nf6 (40% at your level) the game leaves your line (from game data)',
      'Engine: +0.3 after 2.Bc4 (from game data), +0.4 after 2.Nf3 (from game data)',
    ]);
    // 2…Nc6 played itself; the drill asks for the skipped 3.Nf3 off the line.
    expect(view.board.fen).toBe(offLine);
    expect(view.prompt).toMatchObject({ key: offLine, mode: 'follow-up' });
    // The skipped move is still yours to find: the Wikibooks panel stays hidden.
    expect(view.explain).toBeUndefined();
    const writes = session.move('g1f3', ++t);
    expect(logs(writes).map((e) => [e.cardKey, e.grade, e.flags])).toEqual([[k(2), 'good', ['order']]]);
    // The quiz item ends at 3.Bc4, which is not graded this time.
    expect(session.view.status).toBe('finished');
    expect(session.view.summary).toMatchObject({ learned: 3, failed: 0 });
  });

  it('a sound other order whose most played reply leaves the line is a soft fail, after the slip offer', () => {
    const log = learnedLog();
    let t = T0 + 10 * DAY;
    const session = new DrillSession(input(log), t);
    session.move('e2e4', ++t);
    // 2.Nc3: sound by the bundle (+0.3 against +0.4), but no reply leads back to the line.
    expect(session.move('b1c3', ++t)).toEqual([]);
    const lines = [
      'After 2…Nf6 (60% at your level) the game leaves your line (from game data)',
      'After 2…Nc6 (40% at your level) the game leaves your line (from game data)',
      'Engine: +0.3 after 2.Nc3 (from game data), +0.4 after 2.Nf3 (from game data)',
    ];
    expect(session.view).toMatchObject({ order: lines, slip: { played: 'Nc3' } });
    const writes = session.answer(false, ++t);
    expect(logs(writes).map((e) => [e.cardKey, e.move, e.grade, e.flags])).toEqual([[k(2), 'b1c3', 'again', []]]);
    // The facts stay with the answer.
    expect(session.view).toMatchObject({ order: lines, reveal: { moves: ['Nf3'], sound: true } });
    expect(revealText(session.view.reveal!)).toBe('OK — but your move here is Nf3');
    session.move('g1f3', ++t);
    expect(session.view.order).toBeUndefined();
  });

  it('a miss offers a slip; "Show my move" reveals the answer, fails the card and retries it unrecorded', () => {
    const log = learnedLog();
    const t0 = T0 + 10 * DAY;
    let t = t0;
    const inp = input(log);
    const session = new DrillSession(inp, t);
    expect(session.view.prompt).toMatchObject({ key: k(0), mode: 'due' });
    expect(session.move('e2e4', ++t)).toHaveLength(1);
    // 2.d4 is not in the data: it waits for the evaluation chain, with no prompt meanwhile.
    expect(session.move('d2d4', ++t)).toEqual([]);
    expect(session.view).toMatchObject({ checking: true, board: { fen: key(['e4', 'e5', 'd4']), lastMove: ['d2', 'd4'] } });
    expect(session.view.prompt).toBeUndefined();
    expect(session.view.slip).toBeUndefined();
    // The card, the position after 2.d4, and the position after the line's 2.Nf3 (for the facts).
    expect(session.evaluationRequest).toEqual({ id: 1, keys: [k(2), key(['e4', 'e5', 'd4']), k(3)] });
    // No evaluation anywhere: not sound, so no order check.
    expect(session.evaluated(1, new Map(), ++t)).toEqual([]);
    expect(session.view.checking).toBeUndefined();
    expect(session.view).toMatchObject({ slip: { played: 'd4' } });
    expect(session.view.prompt).toBeUndefined();
    expect(session.view.order).toBeUndefined();
    // Moves wait for the answer.
    expect(session.move('g1f3', ++t)).toEqual([]);

    const failed = session.answer(false, ++t);
    expect(logs(failed).map((e) => [e.cardKey, e.move, e.grade, e.flags])).toEqual([[k(2), 'd2d4', 'again', []]]);
    expect(session.view.reveal).toEqual({ moves: ['Nf3'], sound: false });
    expect(revealText(session.view.reveal!)).toBe('Your move here is Nf3');
    expect(session.view.board).toMatchObject({ fen: k(2), arrow: ['g1', 'f3'] });
    // The answer must be played to go on; it is not logged.
    expect(session.move('f1c4', ++t)).toEqual([]);
    expect(session.move('g1f3', ++t)).toEqual([]);
    expect(session.view.reveal).toBeUndefined();
    // Later cards in the item are Hard after the miss.
    expect(logs(session.move('f1c4', ++t)).map((e) => [e.cardKey, e.grade])).toEqual([[k(4), 'hard']]);

    // The item has ended: its miss, your move and the move you played, until "Continue".
    expect(session.view).toMatchObject({
      status: 'misses',
      misses: [
        {
          yours: { text: 'Your move 2.Nf3', path: [k(0), k(1), k(2), k(3)] },
          played: { text: 'You played 2.d4', path: [k(0), k(1), k(2), key(['e4', 'e5', 'd4'])] },
        },
      ],
    });
    expect(session.view.prompt).toBeUndefined();
    expect(session.view.explain).toBeUndefined();
    expect(session.move('g1f3', ++t)).toEqual([]);
    session.continue(++t);
    expect(session.view.misses).toBeUndefined();

    // The retry: the line plays itself up to 2.Nf3, and nothing is logged.
    expect(session.view.prompt).toMatchObject({ key: k(2), mode: 'due' });
    expect(session.view.left).toBe(1);
    expect(session.move('g1f3', ++t)).toEqual([]);
    expect(session.view.summary).toMatchObject({ reviewed: 3, learned: 0, failed: 1 });
  });

  it('a move judged sound by an evaluation from outside the bundle gets the move-order check and a soft fail', () => {
    const log = learnedLog();
    let t = T0 + 10 * DAY;
    const session = new DrillSession(input(log), t);
    session.move('e2e4', ++t);
    expect(session.move('d2d4', ++t)).toEqual([]);
    const request = session.evaluationRequest!;
    // +0.35 after 2.d4 (cloud or Stockfish) against +0.4 before it: sound. No reply in the data
    // leads back, so the order matters: the facts, then the slip offer.
    expect(session.evaluated(request.id, new Map([[key(['e4', 'e5', 'd4']), fromCloud(35)]]), ++t)).toEqual([]);
    expect(session.view).toMatchObject({
      order: ['Engine: +0.4 after 2.d4 (Lichess cloud), +0.4 after 2.Nf3 (from game data)'],
      slip: { played: 'd4' },
    });
    expect(logs(session.answer(false, ++t)).map((e) => [e.cardKey, e.grade, e.flags])).toEqual([[k(2), 'again', []]]);
    expect(revealText(session.view.reveal!)).toBe('OK — but your move here is Nf3');
  });

  it('a move judged unsound by an evaluation from outside the bundle gets the neutral answer', () => {
    const log = learnedLog();
    let t = T0 + 10 * DAY;
    const session = new DrillSession(input(log), t);
    session.move('e2e4', ++t);
    session.move('d2d4', ++t);
    session.evaluated(session.evaluationRequest!.id, new Map([[key(['e4', 'e5', 'd4']), fromStockfish(-200)]]), ++t);
    expect(session.view.order).toBeUndefined();
    expect(logs(session.answer(false, ++t)).map((e) => e.grade)).toEqual(['again']);
    expect(revealText(session.view.reveal!)).toBe('Your move here is Nf3');
  });

  it('with no evaluation anywhere (bundle, cloud and Stockfish all fail), a miss is Again with the neutral answer', async () => {
    const log = learnedLog();
    let t = T0 + 10 * DAY;
    const evaluator = createEvaluator({
      now: () => t,
      fetch: vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))),
      engine: createEngine(() => {
        throw new ReferenceError('Worker is not defined');
      }),
    });
    const session = new DrillSession(input(log), t);
    const delivered: Write[][] = [];
    const checks = new EvaluationChecks(session, data, { evaluator, now: () => ++t }, (call) => delivered.push(call()), (e) => {
      throw e;
    });
    session.move('e2e4', ++t);
    expect(session.move('d2d4', ++t)).toEqual([]);
    checks.start();
    await vi.waitFor(() => expect(session.view.checking).toBeUndefined());
    expect(delivered).toEqual([[]]);
    expect(session.view.order).toBeUndefined();
    expect(session.view.slip).toEqual({ played: 'd4' });
    expect(logs(session.answer(false, ++t)).map((e) => [e.cardKey, e.move, e.grade])).toEqual([[k(2), 'd2d4', 'again']]);
    expect(revealText(session.view.reveal!)).toBe('Your move here is Nf3');
  });

  it('takes no moves while a move waits for its evaluations, and drops a result for another move or after a stop', () => {
    const log = learnedLog();
    let t = T0 + 10 * DAY;
    const session = new DrillSession(input(log), t);
    session.move('e2e4', ++t);
    session.move('d2d4', ++t);
    const request = session.evaluationRequest!;
    const version = session.view.board.version;
    expect(session.move('g1f3', ++t)).toEqual([]);
    expect(session.view.board).toMatchObject({ fen: key(['e4', 'e5', 'd4']), version: version + 1 });
    expect(session.answer(false, ++t)).toEqual([]);
    expect(session.evaluated(request.id + 1, new Map(), ++t)).toEqual([]);
    expect(session.view.checking).toBe(true);

    session.stop();
    expect(session.evaluationRequest).toBeUndefined();
    expect(session.evaluated(request.id, new Map(), ++t)).toEqual([]);
    expect(session.view.status).toBe('error');
    expect(session.view.checking).toBeUndefined();
    expect(session.view.slip).toBeUndefined();
    expect(session.view.reveal).toBeUndefined();
  });

  it('a move that waits is graded when it was made; the prompt after it is timed from when it is shown', () => {
    // 2.Bc4 has no evaluation in this bundle.
    const rows = positions.map((row): PositionRow => (row[0] === afterBc4 ? [afterBc4, 1000, null, null, null] : row));
    const inp = input([], undefined, openingDataFromRows([['time_control', 'rapid']], rows, moves));
    let t = T0;
    const session = new DrillSession(inp, t);
    session.move('e2e4', ++t);
    session.move('g1f3', ++t);
    session.move('f1c4', ++t);
    session.continue(++t);
    session.move('e2e4', ++t);
    expect(session.move('f1c4', ++t)).toEqual([]);
    const request = session.evaluationRequest!;
    expect(request.keys).toEqual([k(2), afterBc4, k(3)]);
    // The evaluations come 30 s later; the skipped move is played 10 s after the follow-up shows.
    t += 30_000;
    expect(session.evaluated(request.id, new Map([[afterBc4, fromCloud(30)]]), t)).toEqual([]);
    expect(session.view.prompt).toMatchObject({ key: offLine, mode: 'follow-up' });
    t += 10_000;
    expect(logs(session.move('g1f3', t)).map((e) => [e.cardKey, e.grade, e.flags])).toEqual([[k(2), 'good', ['order']]]);
  });

  it('another move at the follow-up waits for its evaluations too: sound, it is a soft fail', () => {
    const inp = input();
    let t = T0;
    const session = new DrillSession(inp, t);
    session.move('e2e4', ++t);
    session.move('g1f3', ++t);
    session.move('f1c4', ++t);
    session.continue(++t);
    session.move('e2e4', ++t);
    session.move('f1c4', ++t);
    expect(session.view.prompt).toMatchObject({ key: offLine, mode: 'follow-up' });
    expect(session.move('d2d3', ++t)).toEqual([]);
    const request = session.evaluationRequest!;
    expect(request.keys).toEqual([offLine, key(['e4', 'e5', 'Bc4', 'Nc6', 'd3'])]);
    const writes = session.evaluated(request.id, new Map([[key(['e4', 'e5', 'Bc4', 'Nc6', 'd3']), fromCloud(28)]]), ++t);
    expect(logs(writes).map((e) => [e.cardKey, e.move, e.grade, e.flags])).toEqual([[k(2), 'd2d3', 'again', ['order']]]);
    expect(revealText(session.view.reveal!)).toBe('OK — but your move here is Nf3');
  });

  it('another move at the follow-up that is not sound, or has no evaluation, gets the neutral answer', () => {
    for (const evaluation of [fromStockfish(-250), undefined]) {
      let t = T0;
      const session = new DrillSession(input(), t);
      session.move('e2e4', ++t);
      session.move('g1f3', ++t);
      session.move('f1c4', ++t);
      session.continue(++t);
      session.move('e2e4', ++t);
      session.move('f1c4', ++t);
      expect(session.move('d2d3', ++t)).toEqual([]);
      const afterD3 = key(['e4', 'e5', 'Bc4', 'Nc6', 'd3']);
      const writes = session.evaluated(session.evaluationRequest!.id, new Map([[afterD3, evaluation]]), ++t);
      expect(logs(writes).map((e) => [e.cardKey, e.grade, e.flags])).toEqual([[k(2), 'again', ['order']]]);
      expect(revealText(session.view.reveal!)).toBe('Your move here is Nf3');
    }
  });

  it('a waited move is logged at the time it was made, and the states stay equal to a replay of the log', () => {
    // A follow-up miss: logged when played, not when its evaluation arrived 30 s later.
    let t = T0;
    const inp = input();
    const session = new DrillSession(inp, t);
    const writes: Write[] = [];
    for (const uci of ['e2e4', 'g1f3', 'f1c4']) writes.push(...session.move(uci, ++t));
    writes.push(...session.continue(++t));
    for (const uci of ['e2e4', 'f1c4']) writes.push(...session.move(uci, ++t));
    const missedAt = ++t;
    writes.push(...session.move('d2d3', missedAt));
    t += 30_000;
    writes.push(...session.evaluated(session.evaluationRequest!.id, new Map(), t));
    expect(logs(writes).at(-1)).toMatchObject({ cardKey: k(2), move: 'd2d3', grade: 'again', ts: missedAt });
    expect(session.cardStates).toEqual(replay(logs(writes), sessionSettings(settings, OFFSET)));

    // A second miss after a slip: Again with the slip flag, at the time of the move.
    const log = learnedLog();
    t = T0 + 10 * DAY;
    const review = new DrillSession(input(log), t);
    const more: Write[] = [...review.move('e2e4', ++t)];
    more.push(...missOffline(review, 'd2d4', ++t));
    more.push(...review.answer(true, ++t));
    const secondAt = ++t;
    more.push(...review.move('d2d4', secondAt));
    expect(review.view.checking).toBe(true);
    t += 20_000;
    more.push(...review.evaluated(review.evaluationRequest!.id, new Map(), t));
    expect(logs(more).at(-1)).toMatchObject({ cardKey: k(2), move: 'd2d4', grade: 'again', flags: ['slip'], ts: secondAt });
    expect(review.view.reveal).toEqual({ moves: ['Nf3'], sound: false });
    expect(review.cardStates).toEqual(replay([...log, ...logs(more)], sessionSettings(settings, OFFSET)));
  });

  it('judges at once with an evaluation the app already holds in memory: no checking', () => {
    const log = learnedLog();
    let t = T0 + 10 * DAY;
    const afterD4 = key(['e4', 'e5', 'd4']);
    const session = new DrillSession({ ...input(log), cached: (k) => (k === afterD4 ? fromStockfish(35) : undefined) }, t);
    session.move('e2e4', ++t);
    expect(session.move('d2d4', ++t)).toEqual([]);
    expect(session.view.checking).toBeUndefined();
    expect(session.evaluationRequest).toBeUndefined();
    expect(session.view).toMatchObject({
      order: ['Engine: +0.4 after 2.d4 (Stockfish), +0.4 after 2.Nf3 (from game data)'],
      slip: { played: 'd4' },
    });
  });

  it('lists only the replies at or above your coverage goal, then how many rarer replies there are', () => {
    // After 2.Nc3, two more replies with 5 and 3 of 1008 games: below 1 in 100 at reach 1.
    const rare: MoveRow[] = [
      move(afterNc3, 'a7a6', 'a6', key(['e4', 'e5', 'Nc3', 'a6']), 5),
      move(afterNc3, 'h7h6', 'h6', key(['e4', 'e5', 'Nc3', 'h6']), 3),
    ];
    const log = learnedLog();
    const d = openingDataFromRows([['time_control', 'rapid']], positions, [...moves, ...rare]);
    let t = T0 + 10 * DAY;
    const session = new DrillSession(input(log, undefined, d), t);
    session.move('e2e4', ++t);
    session.move('b1c3', ++t);
    expect(session.view.order).toEqual([
      'After 2…Nf6 (60% at your level) the game leaves your line (from game data)',
      'After 2…Nc6 (40% at your level) the game leaves your line (from game data)',
      '2 rarer replies (from game data)',
      'Engine: +0.3 after 2.Nc3 (from game data), +0.4 after 2.Nf3 (from game data)',
    ]);
  });

  it('names an evaluation\'s source', () => {
    expect(sourceLabel({ evaluation: { cp: 1, depth: 30 }, source: 'bundle' })).toBe('(from game data)');
    expect(sourceLabel(fromCloud(1))).toBe('(Lichess cloud)');
    expect(sourceLabel(fromStockfish(1))).toBe('(Stockfish)');
    expect(sourceLabel({ evaluation: { mate: -1, depth: 0 }, source: 'position' })).toBe('(checkmate)');
    expect(sourceLabel({ evaluation: { cp: 0, depth: 0 }, source: 'position' })).toBe('(stalemate)');
  });

  it('a slip retries the card: right on the retry is Hard with the slip flag', () => {
    const log = learnedLog();
    let t = T0 + 10 * DAY;
    const session = new DrillSession(input(log), t);
    session.move('e2e4', ++t);
    missOffline(session, 'd2d4', ++t);
    expect(session.view.board.lastMove).toEqual(['d2', 'd4']);
    expect(session.answer(true, ++t)).toEqual([]);
    expect(session.view.board.fen).toBe(k(2));
    // The board is back on the card: your missed move is no longer highlighted.
    expect(session.view.board.lastMove).toBeUndefined();
    expect(session.view.prompt).toMatchObject({ key: k(2), mode: 'due' });
    const writes = session.move('g1f3', ++t);
    expect(logs(writes).map((e) => [e.grade, e.flags])).toEqual([['hard', ['slip']]]);
    // A slip does not make later cards Hard.
    expect(logs(session.move('f1c4', ++t)).map((e) => e.grade)).toEqual(['good']);
  });

  it('a failed retry comes back once more, then not again', () => {
    const log = learnedLog();
    let t = T0 + 10 * DAY;
    const session = new DrillSession(input(log), t);
    session.move('e2e4', ++t);
    missOffline(session, 'd2d4', ++t);
    session.answer(false, ++t);
    session.move('g1f3', ++t);
    session.move('f1c4', ++t);
    session.continue(++t);
    const failRetry = () => {
      expect(session.view.prompt).toMatchObject({ key: k(2), mode: 'due' });
      missOffline(session, 'd2d4', ++t);
      expect(session.answer(false, ++t)).toEqual([]);
      expect(session.move('g1f3', ++t)).toEqual([]);
      expect(session.view.status).toBe('misses');
      session.continue(++t);
    };
    failRetry(); // the first retry
    failRetry(); // queued again, once
    expect(session.view.status).toBe('finished');
  });

  it('learning-step cards that fall due during the session come back', () => {
    const log = learnedLog();
    let t = T0 + 10 * DAY;
    const inp = input(log);
    const session = new DrillSession(inp, t);
    session.move('e2e4', ++t);
    missOffline(session, 'd2d4', ++t);
    session.answer(false, ++t);
    session.move('g1f3', ++t);
    session.move('f1c4', ++t);
    session.continue(++t);
    // Wait out the 10-minute relearning step before answering the retry.
    t += 11 * MIN;
    const writes = session.move('g1f3', t);
    expect(writes).toEqual([]);
    // 2.Nf3 is in relearning and due: it comes back as a learning item, which is logged.
    expect(session.view.status).toBe('running');
    expect(session.view.prompt).toMatchObject({ key: k(2), mode: 'due' });
    expect(logs(session.move('g1f3', ++t)).map((e) => [e.cardKey, e.grade])).toEqual([[k(2), 'good']]);
    expect(session.view.status).toBe('finished');
  });

  it('puts the board back on the line, without a last move, after another accepted move', () => {
    const accepted = new Map<PositionKey, StoredAccepted>([[k(2), { key: k(2), moves: ['g1f3', 'b1c3'], source: 'edited', ts: T0 - DAY }]]);
    const log = learnedLog();
    let t = T0 + 10 * DAY;
    const session = new DrillSession(input(log, accepted), t);
    session.move('e2e4', ++t);
    // 2.Nc3 is accepted too: the line goes on from 2.Nf3, so the board is reset and 2…Nc6 plays.
    expect(logs(session.move('b1c3', ++t)).map((e) => [e.move, e.grade])).toEqual([['b1c3', 'good']]);
    expect(session.view.board).toMatchObject({ fen: k(4), lastMove: ['b8', 'c6'] });
    expect(session.view.prompt).toMatchObject({ key: k(4) });
  });

  it('a failed save stops the session, and nothing more is written', async () => {
    await db.reviewLog.clear();
    await db.repertoire.clear();
    let t = T0;
    const session = new DrillSession(input(), t);
    const errors: unknown[] = [];
    const writer = new DrillWriter((error) => {
      errors.push(error);
      session.stop();
    });
    // The second log entry fails to save.
    const add = db.reviewLog.add.bind(db.reviewLog);
    let calls = 0;
    const spy = vi
      .spyOn(db.reviewLog, 'add')
      .mockImplementation(((...args: Parameters<typeof add>) =>
        ++calls === 2 ? Promise.reject(new Error('disk full')) : add(...args)) as typeof add);
    try {
      writer.push(session.move('e2e4', ++t));
      writer.push(session.move('g1f3', ++t));
      // Taken before the failure is known: queued, then skipped.
      writer.push(session.move('f1c4', ++t));
      await writer.idle();
    } finally {
      spy.mockRestore();
    }
    expect(errors).toEqual([new Error('disk full')]);
    expect(writer.failed).toBe(true);
    expect(session.view.status).toBe('error');
    // Only the first introduction is stored, with its accepted move: the second's accepted move
    // is written after its log entry, so it was skipped too.
    expect((await db.reviewLog.toArray()).map((e) => e.cardKey)).toEqual([k(0)]);
    expect((await db.repertoire.toArray()).map((e) => e.key)).toEqual([k(0)]);
    // No further moves are taken, and later writes are skipped.
    expect(session.move('e2e4', ++t)).toEqual([]);
    writer.push([{ kind: 'accepted', key: k(4), moves: ['f1c4'], ts: t }]);
    await writer.idle();
    expect(await db.repertoire.count()).toBe(1);
    expect(errors).toHaveLength(1);
  });

  it('a stopped session takes no more moves, answers or continues', () => {
    let t = T0;
    const session = new DrillSession(input(), t);
    session.stop();
    expect(session.view.status).toBe('error');
    expect(session.view.prompt).toBeUndefined();
    expect(session.move('e2e4', ++t)).toEqual([]);
    expect(session.answer(false, ++t)).toEqual([]);
    expect(session.continue(++t)).toEqual([]);
    expect(session.view.status).toBe('error');
  });

  it('counts due cards, and the new cards the next session would introduce (DIRECTIVES 1.16)', () => {
    const s = sessionSettings(settings, OFFSET);
    const counts = (log: LogEntry[], at: number, ss = s) => {
      const inp = input(log);
      return todayCounts(inp.rep, inp.lessons, log, ss, at);
    };
    // One lesson of three cards: the session introduces three, though ten are left today.
    expect(counts([], T0)).toEqual({ due: 0, newLeft: 3 });
    let t = T0;
    const fresh = input();
    const intro = logs(answerAll(new DrillSession(fresh, t), () => ++t, fresh)).filter((e) => e.grade === null);
    expect(intro).toHaveLength(3);
    // Every card already introduced: none, the day's limit not used up or a new day.
    const log = learnedLog();
    expect(counts(log, T0 + 10 * DAY)).toEqual({ due: 3, newLeft: 0 });
    expect(counts(log, T0 - DAY + 30 * MIN)).toEqual({ due: 0, newLeft: 0 });
    // Eight cards elsewhere introduced today: two left, and the three-card lesson does not fit.
    const elsewhere = ['d4', 'c4', 'Nf3', 'g3', 'b3', 'f4', 'Nc3', 'b4'].map((san) => key([san]));
    const busy: LogEntry[] = elsewhere.map((cardKey, i) => ({
      v: 1, ts: T0 - HOUR + i, cardKey, move: 'e7e5', grade: null, assisted: true, flags: ['introduced'], source: 'drill',
    }));
    expect(counts(busy, T0)).toEqual({ due: 0, newLeft: 0 });
    // A smaller daily limit on a day with nothing introduced: the lesson is cut to it.
    expect(counts([], T0, { ...s, newPerDay: 2 })).toEqual({ due: 0, newLeft: 2 });
  });
});

describe('a session on the committed bundle (Black: Sicilian Defense)', () => {
  let data: OpeningData;
  let eco: EcoData;
  const sicilian: Pick = { id: 1, side: 'black', eco: 'B20', name: 'Sicilian Defense', sans: ['e4', 'c5'] };

  beforeAll(async () => {
    const bytes = readFileSync(new URL('../../../data/bundles/2025-09-800-rapid.sqlite.gz', import.meta.url));
    vi.stubGlobal('fetch', async () => new Response(new Uint8Array(bytes)));
    data = await loadBundle('bundle.sqlite.gz', () => initSqlJs());
    vi.unstubAllGlobals();
    eco = loadEco();
  });

  function input(log: LogEntry[]): DrillInput {
    const stored = { picks: [sicilian], accepted: new Map<PositionKey, StoredAccepted>(), settings: defaultSettings };
    const { rep, lessons } = buildView(data, eco.graph, stored);
    return { data, rep, lessons, picks: stored.picks, accepted: stored.accepted, settings: defaultSettings, log, dayStartOffset: OFFSET };
  }

  it("a Black lesson teaching 1…c5 explains the position after it with the committed index's Sicilian page", () => {
    const index = parseIndex(JSON.parse(readFileSync(new URL('../../../data/wikibooks/index.json', import.meta.url), 'utf8')));
    const inp = input([]);
    const session = new DrillSession(inp, T0);
    const afterE4 = key(['e4']);
    const afterC5 = key(['e4', 'c5']);
    expect(session.view.prompt).toMatchObject({ key: afterE4, mode: 'new', show: { uci: 'c7c5' } });
    expect(session.view.explain).toEqual({ path: [key([]), afterE4, afterC5] });
    expect(explainPosition(index, inp.data, session.view.explain?.path ?? [])).toMatchObject({
      kind: 'page',
      page: { title: 'Chess Opening Theory/1. e4/1...c5', key: afterC5 },
    });
  });

  it('learns at most the daily limit, then reviews it all ten minutes later', () => {
    let t = T0;
    const first = input([]);
    const learn = new DrillSession(first, t);
    expect(learn.view.board.orientation).toBe('black');
    const ends: { why: string; next?: string }[] = [];
    const learned = logs(answerAll(learn, () => (t += 2000), first, [], ends));
    // The first lesson (6 cards) ends where the bundle has no reply after 6…exd5; the second
    // (2 cards) at the advantage stop. Each names the next lesson in order.
    expect(first.lessons.map((l) => l.cards.length).slice(0, 2)).toEqual([6, 2]);
    expect(ends).toEqual([
      { why: 'Line ends: no reply above your goal (from game data)', next: `Next lesson: ${first.lessons[1]?.name}` },
      { why: expect.stringMatching(/^Line ends: advantage, about \d+% at your level, \d+(\.5)? of \d+ games \(from game data\)$/), next: `Next lesson: ${first.lessons[2]?.name}` },
    ]);
    const introduced = learned.filter((e) => e.grade === null);
    expect(introduced.length).toBeGreaterThan(0);
    expect(introduced.length).toBeLessThanOrEqual(10);
    expect(learned.filter((e) => e.grade !== null).every((e) => e.grade === 'good')).toBe(true);
    expect(learn.view.summary).toEqual({ reviewed: 0, learned: introduced.length, failed: 0, nextDue: 'Next card due in 10 min' });

    const s = sessionSettings(defaultSettings, OFFSET);
    t += 10 * MIN;
    const home = todayCounts(first.rep, first.lessons, learned, s, t);
    expect(home.due).toBe(introduced.length);
    expect(home.newLeft).toBeLessThanOrEqual(10 - introduced.length);
    const second = input(learned);

    const review = new DrillSession(second, t);
    const reviewed = logs(answerAll(review, () => (t += 2000), second));
    expect(reviewed.filter((e) => e.grade === 'good').length).toBeGreaterThan(0);
    // Home's new count was what this session introduced (DIRECTIVES 1.16).
    expect(reviewed.filter((e) => e.flags.includes('introduced')).length).toBe(home.newLeft);
    expect(review.view.summary).toMatchObject({ reviewed: introduced.length, failed: 0 });
  });
});
