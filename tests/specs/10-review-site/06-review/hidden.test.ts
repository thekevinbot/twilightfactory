/**
 * The review tab while another tab is on screen. The site answers one read at a time, so what a hidden tab asks for
 * holds up the one Kevin is looking at (#2315).
 */
import type { Page } from 'playwright-core';
import { beforeEach, describe, expect, test } from 'vitest';
import { openPage } from '../../../utils/browser.ts';
import { reviewSite } from '../../../utils/mod-tab.ts';
import {
  cardOf,
  landFlags,
  openReview,
  writeFlag,
} from '../../../utils/review-tab.ts';
import { SOON_MS } from '../../../utils/until.ts';

const site = reviewSite(
  {},
  {
    prepare: cwd =>
      landFlags(cwd, { ab01: { level: 1, comment: 'There from the start.' } }),
  },
);

const tab = (page: Page, name: string) =>
  page.getByLabel('tabs').getByRole('link', { name, exact: true });

/** A page opened at the system tab, with every read of the flags it made. */
describe('A page opened on another tab', () => {
  let page: Page;
  let asked: string[] = [];
  beforeEach(async () => {
    asked = [];
    const note = async (opened: Page) => {
      await opened.route('**/api/reviews**', route => {
        asked.push(new URL(route.request().url()).pathname);
        return route.continue();
      });
    };
    ({ page } = await openPage(new URL('system/', site().url).href, note));
    await page
      .locator('#system figure[data-metric="merges"]')
      .waitFor({ timeout: 20_000 });
    page.setDefaultTimeout(SOON_MS);
  }, 60_000);

  /** The flags and the first card's diff were read before the system tab's own numbers (#2315). */
  test('It reads the flags once the review tab is opened, not before', async () => {
    expect(asked).toEqual([]);
    await tab(page, 'review').click();
    await cardOf(page).getByText('There from the start.').waitFor();
    expect(asked).toContain('/api/reviews');
  });
});

/** Agents write flags while Kevin is elsewhere on the page (#1482). */
describe('A review tab left for another', () => {
  let page: Page;
  beforeEach(async () => {
    page = await openReview(site().url);
    await tab(page, 'mod').click();
  }, 60_000);

  /** The new flag is more severe, so it heads the deck, one step back from the card he left. */
  test('It has the flags written meanwhile when he comes back', async () => {
    writeFlag(site().cwd, 'ab00', { level: 0, comment: 'Written meanwhile.' });
    await tab(page, 'review').click();
    await page.getByRole('button', { name: 'L0', exact: true }).click();
    await cardOf(page).getByText('Written meanwhile.').waitFor();
  });
});
