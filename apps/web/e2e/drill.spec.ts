import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { playFromKey, type PositionKey } from '@opening-trainer/core';
import { expect, test, type BrowserContext } from '@playwright/test';
import { Chess } from 'chessops/chess';
import { parseFen } from 'chessops/fen';
import { makeSquare } from 'chessops/util';
import initSqlJs from 'sql.js';
import { playMove, runSession } from './helpers';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -' as PositionKey;

/** The position keys of the bundle the app loads. */
async function bundleKeys(): Promise<Set<string>> {
  const bytes = gunzipSync(readFileSync(new URL('../../../data/bundles/2025-09-800-rapid.sqlite.gz', import.meta.url)));
  const SQL = await initSqlJs();
  const db = new SQL.Database(bytes);
  try {
    return new Set(db.exec('SELECT key FROM positions')[0]?.values.map(([key]) => String(key)));
  } finally {
    db.close();
  }
}

/** A legal move at `key` (UCI) into a position that is not in the bundle. */
function moveOutsideBundle(key: string, keys: ReadonlySet<string>): string {
  const setup = parseFen(key);
  const pos = setup.isOk ? Chess.fromSetup(setup.value) : undefined;
  if (!pos?.isOk) throw new Error(`not a position: ${key}`);
  for (const [from, dests] of pos.value.allDests()) {
    for (const to of dests) {
      const uci = `${makeSquare(from)}${makeSquare(to)}`;
      const after = playFromKey(key as PositionKey, uci)?.to;
      if (after !== undefined && !keys.has(after)) return uci;
    }
  }
  throw new Error(`every move at ${key} is in the bundle`);
}

/**
 * A neutral stand-in for the MediaWiki API (headings and placeholder sentences, never Wikibooks
 * text): every page answers with the same extract, so the smoke test never reaches Wikibooks.
 */
const WIKIBOOKS_EXTRACT = '== Heading one ==\nSentence one. Sentence two.\n\n== Heading two ==\nSentence three.';

/**
 * Keeps the smoke test off the network: the Lichess cloud and the Stockfish files are blocked, so
 * a position the bundle does not evaluate gets no evaluation at all; Wikibooks answers with
 * `WIKIBOOKS_EXTRACT`. Returns the number of Wikibooks requests so far.
 */
async function routeServices(context: BrowserContext): Promise<() => number> {
  await context.route(/^https:\/\/([a-z]+\.)?lichess\.org\//, (route) => route.abort());
  await context.route(/\/stockfish\//, (route) => route.abort());
  let wikibooksRequests = 0;
  await context.route(/^https:\/\/([a-z]+\.)?wikibooks\.org\//, (route) => {
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'Api-User-Agent' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    wikibooksRequests++;
    const title = new URL(route.request().url()).searchParams.get('titles') ?? '';
    const pages = [{ pageid: 1, ns: 0, title, lastrevid: 1, extract: WIKIBOOKS_EXTRACT }];
    return route.fulfill({ headers: cors, contentType: 'application/json', body: JSON.stringify({ query: { pages } }) });
  });
  return () => wikibooksRequests;
}

test('pick an opening, learn its first lessons, review them, back up and restore, drill offline', async ({ browser, page, context }) => {
  const wikibooksRequests = await routeServices(context);
  await page.clock.install();
  await page.goto('/#/openings');

  await page.getByRole('searchbox').fill('Sicilian');
  await page.getByRole('button').filter({ hasText: 'B20' }).first().click();
  await page.getByRole('button', { name: 'Black' }).click();
  await page.getByRole('button', { name: 'Add to my repertoire' }).click();
  await expect(page).toHaveURL(/#\/repertoire/);

  await page.getByRole('link', { name: 'Home' }).click();
  // The new cards the first session will introduce: whole lessons within the 10 of the day.
  const firstText = await page.getByText(/^\d+ new cards? left today$/).textContent();
  const firstNew = Number(firstText?.split(' ')[0]);
  expect(firstNew).toBeGreaterThan(0);
  expect(firstNew).toBeLessThanOrEqual(10);
  await expect(page.getByText('0 cards due')).toBeVisible();
  await page.getByRole('link', { name: 'Start session' }).click();

  // A lesson shows the Wikibooks page of the position after the move it teaches: learning 1…c5,
  // the Sicilian page, shortened, with its credit.
  await expect(page.getByTestId('prompt')).toHaveAttribute('data-mode', 'new');
  await expect(page.getByTestId('prompt')).toContainText('Play 1…c5');
  await expect(page.getByTestId('wikibooks-excerpt')).toHaveText('Sentence one. Sentence two.');
  await expect(page.getByTestId('wikibooks-credit')).toContainText('Shortened from Wikibooks:');
  await expect(page.getByTestId('wikibooks-credit')).toContainText('CC BY-SA 4.0');
  await expect(page.getByTestId('wikibooks-credit').getByRole('link').first()).toHaveText('Chess Opening Theory/1. e4/1...c5');
  await expect(page.getByRole('link', { name: 'Read more on Wikibooks' })).toBeVisible();
  await expect(page.getByTestId('wikibooks-credit').getByRole('link', { name: 'history' })).toHaveAttribute(
    'href',
    /action=history$/,
  );
  expect(wikibooksRequests()).toBeGreaterThan(0);

  const known = new Map<string, string>();
  await runSession(page, known);
  await expect(page.getByTestId('learned')).not.toHaveText('0');
  await expect(page.getByTestId('failed')).toHaveText('0');
  await expect(page.getByText('Next card due in 10 min')).toBeVisible();
  const learned = Number(await page.getByTestId('learned').textContent());
  expect(learned).toBe(firstNew);

  // The lesson quiz put each card in its 10-minute learning step.
  await page.clock.fastForward('00:10:00');
  await page.getByRole('link', { name: 'Back home' }).click();
  await expect(page.getByText(`${learned} card${learned === 1 ? '' : 's'} due`)).toBeVisible();
  // Home's new count is what the next session introduces (DIRECTIVES.md 1.16): whole lessons in
  // order, the first that does not fit stops, so it can be below what is left of the day's limit.
  const newText = await page.getByText(/^\d+ new cards? left today$/).textContent();
  const nextNew = Number(newText?.split(' ')[0]);
  expect(nextNew).toBeLessThanOrEqual(10 - learned);
  await expect(page.getByTestId('last-export')).toHaveText('No export yet · Back up');
  await page.getByRole('link', { name: 'Start session' }).click();

  // A move into a position the bundle does not have: with the cloud and Stockfish blocked there
  // is no evaluation anywhere, so after the slip offer "Show my move" gives the neutral answer.
  const prompt = page.getByTestId('prompt');
  await expect(prompt).toHaveAttribute('data-mode', 'due');
  // A review prompt gives no hint (DIRECTIVES.md 1.10): no excerpt and no game-data line until it is answered or revealed.
  await expect(page.getByTestId('wikibooks')).toHaveCount(0);
  await expect(page.getByText(/^Next move at your level/)).toHaveCount(0);
  const card = await prompt.getAttribute('data-key');
  const mine = card && known.get(card);
  if (!card || !mine) throw new Error('no move known at the first card');
  const miss = moveOutsideBundle(card, await bundleKeys());
  await playMove(page, miss);
  const played = playFromKey(card as PositionKey, miss)?.san;
  await expect(page.getByText(`${played} is not your move here.`)).toBeVisible();
  await expect(page.getByTestId('wikibooks')).toHaveCount(0);
  await page.getByRole('button', { name: 'Show my move' }).click();
  await expect(page.getByText(`Your move here is ${playFromKey(card as PositionKey, mine)?.san}`, { exact: true })).toBeVisible();
  // Nothing at the reveal either: later cards of the item are still to be answered.
  await expect(page.getByTestId('wikibooks')).toHaveCount(0);

  // Once the item has ended, before "Continue": the explanation of your move (the page after it,
  // or the nearest one). The move you played follows when its page differs (unit-tested).
  const mineText = new RegExp(`^Your move \\d+…${playFromKey(card as PositionKey, mine)?.san}$`);
  let checked = false;
  const introduced = new Set<string>();
  await runSession(
    page,
    known,
    async () => {
      if (checked) return;
      checked = true;
      const miss = page.getByRole('region', { name: mineText });
      await expect(miss).toBeVisible();
      await expect(miss.getByTestId('wikibooks-excerpt').or(miss.getByText('No explanation for this position.')).first()).toBeVisible();
    },
    async (key, mode) => {
      if (mode === 'new') introduced.add(key);
      return false;
    },
  );
  expect(checked).toBe(true);
  await expect(page.getByTestId('reviewed')).toHaveText(String(learned));
  await expect(page.getByTestId('failed')).toHaveText('1');
  expect(introduced.size).toBe(nextNew);

  // Remove a pick (DIRECTIVES.md 1.16): removing the Sicilian would drop the cards learned above,
  // so it asks first, with the builder's question; Cancel keeps it.
  await page.getByRole('link', { name: 'Repertoire' }).click();
  await page.getByRole('button', { name: 'Remove pick Sicilian Defense as Black' }).click();
  const removal = page.getByTestId('drop-warning');
  await expect(removal).toContainText(/^This removes \d+ learned cards from your repertoire\. Their history is kept if you switch back\./);
  await expect(removal.getByRole('button', { name: 'Change it' })).toBeVisible();
  await removal.getByRole('button', { name: 'Cancel' }).click();
  await expect(removal).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Remove pick Sicilian Defense as Black' })).toBeEnabled();
  await expect(page.getByText(/^\d+ cards in \d+ lessons$/)).not.toHaveText('0 cards in 0 lessons');

  // A change that drops learned cards asks first (DIRECTIVES.md 1.14): at your first move, 1…e5
  // instead of 1…c5 would drop the Sicilian cards learned above. Cancel keeps 1…c5; "Change it"
  // changes it; going back to 1…c5 drops only cards not learned, so it goes through at once, and
  // the learned cards return with their history.
  const afterE4 = playFromKey(START, 'e2e4')!.to;
  await page.getByRole('link', { name: 'Repertoire' }).click();
  await page.locator(`li[data-key="${afterE4}"]`).getByRole('link', { name: 'Build from here' }).click();
  const here = page.getByTestId('builder-position');
  await expect(here).toHaveAttribute('data-key', afterE4);
  const warning = page.getByTestId('drop-warning');
  await here.getByRole('button', { name: 'Make 1…e5 my move' }).click();
  await expect(warning).toContainText(/^This removes \d+ learned cards from your repertoire\. Their history is kept if you switch back\./);
  await warning.getByRole('button', { name: 'Cancel' }).click();
  await expect(warning).toHaveCount(0);
  await expect(here.locator('[data-uci="c7c5"]')).toHaveAttribute('data-mine', 'true');
  await expect(here.locator('[data-uci="e7e5"]')).toHaveAttribute('data-mine', 'false');
  await here.getByRole('button', { name: 'Make 1…e5 my move' }).click();
  await warning.getByRole('button', { name: 'Change it' }).click();
  await expect(here.locator('[data-uci="e7e5"]')).toHaveAttribute('data-mine', 'true');
  await expect(here.locator('[data-uci="c7c5"]')).toHaveAttribute('data-mine', 'false');
  await here.getByRole('button', { name: 'Make 1…c5 my move' }).click();
  await expect(here.locator('[data-uci="c7c5"]')).toHaveAttribute('data-mine', 'true');
  await expect(warning).toHaveCount(0);

  // Review Focus 5: change the move of the card missed above in the line builder. The card keeps
  // its key, so its history: it comes back as a review, not a lesson, and only the new move is
  // accepted. The cards below its old move leave the repertoire.
  await page.getByRole('link', { name: 'Repertoire' }).click();
  await page.locator(`li[data-key="${card}"]`).getByRole('link', { name: 'Build from here' }).click();
  await expect(page).toHaveURL(/#\/build\?side=black&line=e2e4,/);
  const position = page.getByTestId('builder-position');
  await expect(position).toHaveAttribute('data-key', card);
  const old = position.locator(`[data-uci="${mine}"]`);
  await expect(old).toHaveAttribute('data-mine', 'true');
  await expect(old.getByText('Your move', { exact: true })).toBeVisible();
  // Every move here states its numbers from game data.
  await expect(old).toContainText('(from game data)');
  const other = position.locator('[data-mine="false"]').first();
  const chosen = await other.getAttribute('data-uci');
  if (!chosen) throw new Error('no other move in the builder');
  const row = position.locator(`[data-uci="${chosen}"]`);
  const chosenSan = playFromKey(card as PositionKey, chosen)?.san ?? '';
  const make = row.getByRole('button', { name: new RegExp(`^Make \\d+…${chosenSan.replace(/[+#]/g, '\\$&')} my move$`) });
  // The cards learned after the old move are all reached by another move order here, so none
  // leaves the repertoire and the change goes through without a question.
  await make.click();
  await expect(row.getByText('Your move', { exact: true })).toBeVisible();
  await expect(page.getByTestId('drop-warning')).toHaveCount(0);
  await expect(old).toHaveAttribute('data-mine', 'false');
  await expect(position.getByText('Your choice')).toBeVisible();
  // Following the new move: White's replies after it, each followed or greyed.
  await row.getByRole('button', { name: new RegExp(`^\\d+…${chosenSan.replace(/[+#]/g, '\\$&')}$`) }).click();
  await expect(page).toHaveURL(new RegExp(`,${chosen}$`));
  await expect(position).toHaveAttribute('data-turn', 'theirs');

  // The card missed above is due again after its 10-minute relearning step (with any other card
  // still in a learning step, such as one reached by another move order).
  await page.clock.fastForward('00:10:00');
  await page.getByRole('link', { name: 'Home', exact: true }).click();
  await expect(page.getByText(/^[1-9]\d* cards? due$/)).toBeVisible();
  await page.getByRole('link', { name: 'Start session' }).click();
  // First the card is shown once with its new move, as a lesson step (DIRECTIVES.md 1.16), before
  // the reviews, and it is not asked again in that session (1.17). The card after 1.e4, changed to
  // 1…e5 and back to 1…c5 above, still has the move it was learned with, so it is not shown.
  expect(card).not.toBe(afterE4);
  known.set(card, chosen);
  let shown = 0;
  await runSession(page, known, undefined, async (key, mode) => {
    if (key === afterE4) expect(mode).not.toBe('new');
    if (key !== card) return false;
    expect(mode).toBe('new');
    shown++;
    await expect(prompt).toHaveAttribute('data-uci', chosen);
    await expect(prompt).toContainText(new RegExp(`Play \\d+…${chosenSan.replace(/[+#]/g, '\\$&')}`));
    await expect(page.getByText('Your choice')).toBeVisible();
    // The Wikibooks panel after the move, as in a lesson.
    await expect(page.getByTestId('wikibooks')).toBeVisible();
    return false;
  });
  expect(shown).toBe(1);
  await expect(page.getByTestId('failed')).toHaveText('0');

  // It stayed due: the next session asks it as a review (its history is kept), where the old move
  // is no longer accepted and the new one is. It is not shown again.
  await page.getByRole('link', { name: 'Back home' }).click();
  await page.getByRole('link', { name: 'Start session' }).click();
  let atCard = false;
  await runSession(page, known, undefined, async (key, mode) => {
    if (key !== card) return false;
    expect(mode).not.toBe('new');
    if (atCard) return false;
    atCard = true;
    expect(mode).toBe('due');
    await playMove(page, mine);
    await expect(page.getByText(`${playFromKey(card as PositionKey, mine)?.san} is not your move here.`)).toBeVisible();
    await page.getByRole('button', { name: 'Slip — try again' }).click();
    return true;
  });
  expect(atCard).toBe(true);
  await expect(page.getByTestId('failed')).toHaveText('0');
  // Backup: export, a file from another app changes nothing, clear storage, import; Home shows the
  // same counts. A month later, so reviews are due and new cards are left.
  await page.clock.fastForward(30 * 24 * 3_600_000);
  await page.getByRole('link', { name: 'Home', exact: true }).click();
  const due = page.getByText(/^\d+ cards? due$/);
  const newLeft = page.getByText(/^\d+ new cards? left today$/);
  await expect(due).toBeVisible();
  const counts = [await due.textContent(), await newLeft.textContent()];
  expect(counts[0]).not.toBe('0 cards due');

  // Settings ask before dropping learned cards (DIRECTIVES.md 1.15): depth 1 keeps only your first
  // move. Cancel keeps everything; "Change it" saves; depth 12 again brings the cards back at once.
  await page.getByRole('link', { name: 'Settings', exact: true }).click();
  const depth = page.getByLabel('Repertoire depth');
  await expect(depth).toHaveValue('12');
  await depth.fill('1');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(warning).toHaveText(
    /^This removes \d+ learned cards? from your repertoire\. Their history is kept if you switch back\.Change itCancel$/,
  );
  await warning.getByRole('button', { name: 'Cancel' }).click();
  await expect(warning).toHaveCount(0);
  await page.getByRole('link', { name: 'Home', exact: true }).click();
  await expect(due).toHaveText(counts[0]!);
  await page.getByRole('link', { name: 'Settings', exact: true }).click();
  await expect(depth).toHaveValue('12');
  await depth.fill('1');
  await page.getByRole('button', { name: 'Save' }).click();
  await warning.getByRole('button', { name: 'Change it' }).click();
  await expect(page.getByRole('status')).toHaveText('Saved.');
  await depth.fill('12');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(warning).toHaveCount(0);
  await expect(page.getByRole('status')).toHaveText('Saved.');
  await page.getByRole('link', { name: 'Home', exact: true }).click();
  await expect(due).toHaveText(counts[0]!);
  await expect(newLeft).toHaveText(counts[1]!);

  await page.getByRole('link', { name: 'Backup', exact: true }).click();
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export my data' }).click();
  const download = await downloading;
  const today = await page.evaluate(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  });
  expect(download.suggestedFilename()).toBe(`opening-trainer-backup-${today}.json`);
  const file = await download.path();
  const backup = JSON.parse(readFileSync(file, 'utf8')) as {
    format: string;
    reviewLog: { cardKey: string; flags: string[] }[];
    picks: unknown[];
  };
  expect(backup.format).toBe('opening-trainer-backup');
  expect(backup.reviewLog.length).toBeGreaterThan(0);
  expect(backup).not.toHaveProperty('explanations');
  // The card was shown once: one entry with the shown flag.
  expect(backup.reviewLog.filter((e) => e.cardKey === card && e.flags.includes('shown'))).toHaveLength(1);
  // The undone change at the card after 1.e4 showed nothing.
  expect(backup.reviewLog.filter((e) => e.cardKey === afterE4 && e.flags.includes('shown'))).toHaveLength(0);

  const chooser = page.getByLabel('Backup file');
  await chooser.setInputFiles({ name: 'other.json', mimeType: 'application/json', buffer: Buffer.from('{"format":"other"}') });
  await expect(page.getByRole('alert')).toHaveText(
    'other.json cannot be imported: the file is not an Opening Trainer backup. Your data is unchanged.',
  );
  await page.getByRole('link', { name: 'Home', exact: true }).click();
  await expect(due).toHaveText(counts[0]!);
  await expect(newLeft).toHaveText(counts[1]!);
  // Home shows the date of the last export, with the way to Backup (DIRECTIVES.md 1.16).
  await expect(page.getByTestId('last-export')).toHaveText(`Last export: ${today} · Back up`);
  await expect(page.getByTestId('last-export').getByRole('link', { name: 'Back up' })).toHaveAttribute('href', '#/backup');

  // Clear storage: the import goes into a new browser context, whose storage is empty, at the same
  // time on its clock. (Emptying the stores in place needs a reload, and a reload stops the timers
  // of Playwright's installed clock.)
  const empty = await browser.newContext({ baseURL: new URL(page.url()).origin, serviceWorkers: 'block' });
  await routeServices(empty);
  const restored = await empty.newPage();
  await restored.clock.install({ time: await page.evaluate(() => Date.now()) });
  await restored.goto('/#/');
  await expect(restored.getByRole('link', { name: 'Pick an opening' })).toBeVisible();

  await restored.getByRole('link', { name: 'Backup', exact: true }).click();
  await restored.getByLabel('Backup file').setInputFiles(file);
  const question = restored.getByTestId('import-question');
  await expect(question).toContainText(`Exported on ${today}`);
  await expect(question).toContainText(`${backup.reviewLog.length} review log entries`);
  await expect(question).toContainText(`${backup.picks.length} pick`);
  await question.getByRole('button', { name: 'Replace my data' }).click();
  await expect(restored.getByText(`Your data was replaced with the backup exported on ${today}.`)).toBeVisible();
  await restored.getByRole('link', { name: 'Home', exact: true }).click();
  await expect(restored.getByText(/^\d+ cards? due$/)).toHaveText(counts[0]!);
  await expect(restored.getByText(/^\d+ new cards? left today$/)).toHaveText(counts[1]!);

  // Offline after load: with service workers blocked here, the session runs from what the page has
  // already loaded (the bundle, sql.js and the app are in memory; the log in IndexedDB). The
  // service worker's own offline start is the offline-sw project's test (e2e/offline.spec.ts).
  await empty.setOffline(true);
  await restored.getByRole('link', { name: 'Start session' }).click();
  // The edited card was shown once: it stays on its schedule and is not shown again.
  await runSession(restored, known, undefined, async (key, mode) => {
    if (key === card) expect(mode).not.toBe('new');
    return false;
  });
  await expect(restored.getByTestId('reviewed')).not.toHaveText('0');
  await expect(restored.getByTestId('failed')).toHaveText('0');
  await empty.close();
});

test('without the opening data, Settings locks coverage, depth and advantage stop and saves the rest', async ({ page }) => {
  await page.route(/\.sqlite-[^/]*\.gz$/, (route) => route.abort());
  await page.goto('/#/settings');
  await expect(
    page.getByText('Coverage, depth and advantage stop need the opening data, which could not be loaded.'),
  ).toBeVisible();
  for (const label of ['Coverage goal: 1 in N games', 'Repertoire depth', 'Advantage stop (%)']) {
    await expect(page.getByLabel(label)).toBeDisabled();
  }
  await page.getByLabel('New cards a day').fill('15');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('status')).toHaveText('Saved.');
  await page.reload();
  await expect(page.getByLabel('New cards a day')).toHaveValue('15');
  await expect(page.getByLabel('Repertoire depth')).toHaveValue('12');
});
