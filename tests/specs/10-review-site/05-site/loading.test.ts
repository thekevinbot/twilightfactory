/** While a tab waits for its numbers, it draws grey shapes where they will be. On a big repository the system tab stayed blank for 21 seconds, which read as broken (#3326). */
import type { Page } from 'playwright-core';
import { beforeEach, describe, expect, test } from 'vitest';
import { openPage } from '../../../utils/browser.ts';
import { reviewSite } from '../../../utils/mod-tab.ts';
import { SOON_MS } from '../../../utils/until.ts';

const site = reviewSite({});

/** The page's request for the numbers is held back until the test lets it go. */
describe('The system tab before its numbers arrive', () => {
  let page: Page;
  let release: (() => void) | undefined;
  beforeEach(async () => {
    const held = new Promise<void>(resolve => {
      release = resolve;
    });
    ({ page } = await openPage(new URL('system/', site().url).href, opening =>
      opening.route('**/api/analytics', async route => {
        await held;
        await route.continue();
      }),
    ));
    await page.locator('#system [aria-busy="true"]').waitFor({
      timeout: 20_000,
    });
    page.setDefaultTimeout(SOON_MS);
  }, 60_000);

  /** Kevin sees that something is on its way, and where (#3326). */
  test('It shows grey cards and charts, which give way to the real ones', async () => {
    const waiting = page.locator('#system [aria-busy="true"]');
    expect(await waiting.locator('.card').count()).toBe(2);
    expect(await waiting.locator('.bone.chart').count()).toBe(5);
    release?.();
    await waiting.waitFor({ state: 'detached' });
    await page
      .locator('#system canvas[aria-label]')
      .count()
      .then(drawn => expect(drawn).toBeGreaterThan(0));
  });
});
