import { expect, test, type Page } from '@playwright/test';

/** Plays `uci` on the drill board by clicking its from and to squares. */
async function playMove(page: Page, uci: string): Promise<void> {
  const box = await page.locator('cg-board').boundingBox();
  if (!box) throw new Error('the board is not on the page');
  const orientation = await page.getByTestId('board').getAttribute('data-orientation');
  const point = (square: string) => {
    const file = square.charCodeAt(0) - 'a'.charCodeAt(0);
    const rank = Number(square[1]) - 1;
    const column = orientation === 'black' ? 7 - file : file;
    const row = orientation === 'black' ? rank : 7 - rank;
    return { x: box.x + ((column + 0.5) * box.width) / 8, y: box.y + ((row + 0.5) * box.height) / 8 };
  };
  const from = point(uci.slice(0, 2));
  const to = point(uci.slice(2, 4));
  await page.mouse.click(from.x, from.y);
  await page.mouse.click(to.x, to.y);
}

/**
 * Runs a drill session to its summary: plays each shown move (read from `data-uci` on the
 * prompt) and remembers it by position, then answers every other prompt with the move shown
 * there earlier. Clicks "Continue" where a lesson's line ends.
 */
async function runSession(page: Page, known: Map<string, string>): Promise<void> {
  const summary = page.getByRole('heading', { name: 'Session summary' });
  const prompt = page.getByTestId('prompt');
  const next = page.getByRole('button', { name: 'Continue' });
  for (let moves = 0; moves < 300; moves++) {
    await expect(summary.or(prompt).or(next).first()).toBeVisible();
    if (await summary.isVisible()) return;
    if (await next.isVisible()) {
      await next.click();
      continue;
    }
    const seq = await prompt.getAttribute('data-seq');
    const key = await prompt.getAttribute('data-key');
    const mode = await prompt.getAttribute('data-mode');
    if (!key || !seq) throw new Error('the prompt has no position');
    let uci: string | null | undefined;
    if (mode === 'new') {
      uci = await prompt.getAttribute('data-uci');
      if (uci) known.set(key, uci);
    } else {
      uci = known.get(key);
    }
    if (!uci) throw new Error(`no move known at ${key} (prompt mode ${mode})`);
    await playMove(page, uci);
    await expect(page.locator(`[data-testid="prompt"][data-seq="${seq}"]`)).toHaveCount(0);
  }
  throw new Error('the session did not end');
}

test('pick an opening, learn its first lessons, review them ten minutes later', async ({ page }) => {
  await page.clock.install();
  await page.goto('/#/openings');

  await page.getByRole('searchbox').fill('Sicilian');
  await page.getByRole('button').filter({ hasText: 'B20' }).first().click();
  await page.getByRole('button', { name: 'Black' }).click();
  await page.getByRole('button', { name: 'Add to my repertoire' }).click();
  await expect(page).toHaveURL(/#\/repertoire/);

  await page.getByRole('link', { name: 'Home' }).click();
  await expect(page.getByText('10 new cards left today')).toBeVisible();
  await expect(page.getByText('0 cards due')).toBeVisible();
  await page.getByRole('link', { name: 'Start session' }).click();

  const known = new Map<string, string>();
  await runSession(page, known);
  await expect(page.getByTestId('learned')).not.toHaveText('0');
  await expect(page.getByTestId('failed')).toHaveText('0');
  await expect(page.getByText('Next card due in 10 min')).toBeVisible();
  const learned = Number(await page.getByTestId('learned').textContent());
  expect(learned).toBeGreaterThan(0);
  expect(learned).toBeLessThanOrEqual(10);

  // The lesson quiz put each card in its 10-minute learning step.
  await page.clock.fastForward('00:10:00');
  await page.getByRole('link', { name: 'Back home' }).click();
  await expect(page.getByText(`${learned} card${learned === 1 ? '' : 's'} due`)).toBeVisible();
  await expect(page.getByText(`${10 - learned} new card${10 - learned === 1 ? '' : 's'} left today`)).toBeVisible();
  await page.getByRole('link', { name: 'Start session' }).click();

  await runSession(page, known);
  await expect(page.getByTestId('reviewed')).toHaveText(String(learned));
  await expect(page.getByTestId('failed')).toHaveText('0');
});
