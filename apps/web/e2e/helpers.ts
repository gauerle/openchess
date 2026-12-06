import { expect, type Page } from '@playwright/test';

/** Plays `uci` on the drill board by clicking its from and to squares. */
export async function playMove(page: Page, uci: string): Promise<void> {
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
 * there earlier. Clicks "Continue" where a lesson's line ends or after an item's misses, after
 * `beforeContinue` has checked the page. `answer` may answer a prompt itself (it returns true).
 */
export async function runSession(
  page: Page,
  known: Map<string, string>,
  beforeContinue?: () => Promise<void>,
  answer?: (key: string, mode: string | null) => Promise<boolean>,
): Promise<void> {
  const summary = page.getByRole('heading', { name: 'Session summary' });
  const prompt = page.getByTestId('prompt');
  const next = page.getByRole('button', { name: 'Continue' });
  for (let moves = 0; moves < 300; moves++) {
    await expect(summary.or(prompt).or(next).first()).toBeVisible();
    if (await summary.isVisible()) return;
    if (await next.isVisible()) {
      await beforeContinue?.();
      await next.click();
      continue;
    }
    const seq = await prompt.getAttribute('data-seq');
    const key = await prompt.getAttribute('data-key');
    const mode = await prompt.getAttribute('data-mode');
    if (!key || !seq) throw new Error('the prompt has no position');
    if (await answer?.(key, mode)) continue;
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
