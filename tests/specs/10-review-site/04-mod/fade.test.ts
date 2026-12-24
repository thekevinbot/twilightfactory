/**
 * An issue that closes stays in the mod tab for a moment with how it ended, then goes, as in the terminal pane (#2123).
 * One that leaves the list still open just goes: it once faded out as if it were merged (#2248).
 */
import type { Page } from 'playwright-core';
import { describe, expect, test } from 'vitest';
import { openIssue } from '../../../utils/claude-pool.ts';
import { modTab, rowNumbers, rowOf } from '../../../utils/mod-tab.ts';

const closed = (stateReason: string) => ({
  state: 'closed',
  stateReason,
  closedAt: new Date().toISOString(),
});

// Notes every row the page fades from now on.
const watchFades = (page: Page) =>
  page.evaluate(() => {
    const faded = new Set<string | undefined>();
    Object.assign(globalThis, { faded });
    new MutationObserver(() => {
      for (const row of document.querySelectorAll<HTMLElement>(
        '.mod-pane .issue-row.fading',
      )) {
        faded.add(row.dataset.number);
      }
    }).observe(document, { subtree: true, childList: true, attributes: true });
  });

const faded = (page: Page) =>
  page.evaluate(() => [
    ...(globalThis as unknown as { faded: Set<string> }).faded,
  ]);

/** Rows hold and fade for a fifth of a second here, not the 6.5 seconds a person sees (#3051). */
describe('A row that leaves the list', () => {
  const tab = modTab(
    {
      ...openIssue(9, 'An epic'),
      ...openIssue(8, 'Under it', { parent: 9 }),
      ...openIssue(6, 'Moves under it'),
      ...openIssue(5, 'Gets iced'),
      ...openIssue(4, 'Not wanted'),
      ...openIssue(3, 'Gets done'),
      ...openIssue(2, 'Stays'),
    },
    '.mod-pane .issue-row[data-number="2"]',
    { env: { TF_FADE_HOLD_MS: '150', TF_FADE_MS: '50' } },
  );

  /** The icon says whether the work landed or was turned down, which the closed issue alone doesn't (#2123). */
  test.for([
    [4, 'Not wanted', 'not_planned', '🚫'],
    [3, 'Gets done', 'completed', '✅'],
  ] as const)(
    '#%i closed: the row shows how it ended, then goes',
    async ([number, title, reason, icon]) => {
      const { page, seed } = tab();
      await seed(openIssue(number, title, closed(reason)));
      const row = page.locator(
        `.mod-pane .issue-row.fading[data-number="${number}"]`,
      );
      await row.waitFor();
      expect(await row.locator('.emoji').textContent()).toBe(icon);
      await row.waitFor({ state: 'detached' });
      expect(await rowNumbers(page)).not.toContain(number);
      expect(await rowNumbers(page)).toContain(2);
    },
  );

  /** `icebox` parks an issue, so nothing ended that a fade could tell of (#2248). */
  test('An issue that gets icebox goes without fading', async () => {
    const { page, seed } = tab();
    await watchFades(page);
    await seed(openIssue(5, 'Gets iced', { labels: ['icebox'] }));
    await rowOf(page, 5).waitFor({ state: 'detached' });
    expect(await faded(page)).toEqual([]);
  });

  /** It is still open, one level down (#2248). */
  test('An issue that moves under an epic shows there without fading', async () => {
    const { page, seed } = tab();
    await watchFades(page);
    await seed(openIssue(6, 'Moves under it', { parent: 9 }));
    await rowOf(page, 6).waitFor({ state: 'detached' });
    await rowOf(page, 9).locator('.disclosure').click();
    await rowOf(page, 6).waitFor();
    expect(await rowOf(page, 6).getAttribute('class')).toContain('sub');
    expect(await faded(page)).toEqual([]);
  });
});
