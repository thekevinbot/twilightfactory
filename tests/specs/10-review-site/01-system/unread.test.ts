/**
 * The system tab's charts and tables take one large read of everything tf keeps, and the machines beside them come over a
 * stream of their own. When that read fails the tab says why in the charts' place, and tries again a minute later
 * (#2866, #2701).
 */
import type { Page } from 'playwright-core';
import { beforeEach, describe, expect, test } from 'vitest';
import { openPage, ready } from '../../../utils/browser.ts';
import { timeLeft } from '../../../utils/until.ts';
import { warmLoop } from '../../../utils/warm-loop.ts';
import { serveWebPane } from '../../../utils/web-pane.ts';
import { whenDone } from '../../../utils/when-done.ts';

const READ = '**/api/analytics';
const WHY = 'the store holds a file tf cannot read';

const tf = warmLoop('acme/widgets');

/** The tab was opened while the read failed. */
describe('The system tab without its numbers', () => {
  let page: Page;
  beforeEach(async () => {
    const { cwd, env, seed } = tf();
    await seed();
    const { url, stop } = await serveWebPane({ cwd, env });
    whenDone(stop);
    ({ page } = await openPage(new URL('/system/', url).href, async opened => {
      await opened.clock.install();
      await opened.route(READ, route =>
        route.fulfill({ status: 500, json: { error: WHY } }),
      );
    }));
    await ready(
      page,
      page.locator('#system figure[data-machine="system"] svg'),
    );
  }, 60_000);

  /** Without the reason it stayed on its grey placeholders, which read as loading. */
  test('says why beside the machines, and draws them once they can be read', async () => {
    const why = page.locator('#system').getByText(WHY);
    expect(await why.isVisible()).toBe(true);
    await page.unroute(READ);
    await page.clock.fastForward(60_000);
    await page
      .locator('#system button[data-zoom="day"]')
      .waitFor({ timeout: timeLeft() });
    expect(await why.count()).toBe(0);
  });
});
