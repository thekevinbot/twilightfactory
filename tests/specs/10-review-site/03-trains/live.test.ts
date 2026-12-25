/**
 * The trains tab stays open all day, so it follows tf's loop by itself: each change shows with no reload and no polling
 * (#2536), over the one stream the page already has (#2701), and what the reader is doing survives it (#3021).
 */
import type { Page } from 'playwright-core';
import { beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { openPage } from '../../../utils/browser.ts';
import { runLoop } from '../../../utils/loop.ts';
import { feeder, openPull, trainStore } from '../../../utils/train.ts';
import { trainsTab } from '../../../utils/trains-tab.ts';
import { whenDone } from '../../../utils/when-done.ts';
import { timeLeft, until } from '../../../utils/until.ts';

const repo = 'acme/widgets';

const waiting = (pull: number) => `section.apart li.cell[data-pull="${pull}"]`;

// The browser's own record of what the page has fetched.
const asked = (page: Page) =>
  page.evaluate(() =>
    performance
      .getEntriesByType('resource')
      .map(({ name }) => new URL(name).pathname),
  );

/** #12 and #13 wait for a train, and none is open. More pull requests are opened while the tab is. */
describe('The open trains tab', () => {
  const tab = trainsTab(
    repo,
    [12, 13, 14, 15],
    checkout =>
      trainStore(
        checkout,
        [12, 13].map(number => feeder(checkout, number)),
      ),
    waiting(13),
  );
  const opens = (number: number) =>
    tab().seed({
      [`pull-requests/${number}.json`]: openPull(
        repo,
        number,
        `issue-${number}`,
        tab().checkout.heads.get(number) ?? '',
        { mergeable: 'conflicting' },
      ),
    });

  /** The tab reads the whole view once and listens from then on, and never to a second stream of its own (#2536, #2701). */
  test('a new pull request shows without a reload or a second read', async () => {
    const { page } = tab();
    await opens(14);
    await page
      .locator(waiting(14))
      .waitFor({ state: 'attached', timeout: timeLeft() });
    const paths = await asked(page);
    expect(paths.filter(path => path === '/api/system').length).toBe(1);
    expect(paths).not.toContain('/api/system/stream');
  });

  /** A redraw used to replace the button under the reader's finger, and the press was lost (#3017, #3021). */
  test('a redraw keeps the button the reader is on, and its focus', async () => {
    const { page } = tab();
    const button = page.getByRole('button', { name: 'Start a train now' });
    await button.focus({ timeout: timeLeft() });
    const held = await button.evaluateHandle(element => element);
    await opens(15);
    await page
      .locator(waiting(15))
      .waitFor({ state: 'attached', timeout: timeLeft() });
    expect(
      await held.evaluate(element => [
        element.isConnected,
        document.activeElement === element,
      ]),
    ).toEqual([true, true]);
  });

  /** A page opened on the tab, watched from its first frame. */
  describe('opened anew', () => {
    let page: Page;
    beforeEach(async () => {
      ({ page } = await openPage('about:blank'));
      await page.addInitScript(() => {
        const seen = { blank: 0, drawn: 0 };
        Object.assign(globalThis, { seen });
        new MutationObserver(() => {
          const board = document.querySelector('#trains .board');
          if (board) {
            seen[board.childElementCount === 0 ? 'blank' : 'drawn'] += 1;
          }
        }).observe(document, { childList: true, subtree: true });
      });
    }, 60_000);

    /** The first view can take seconds to build, and an empty board until then read as a page that never loads (#3225). */
    test('is never blank while it loads', async () => {
      await page.goto(new URL('/trains', tab().url).href);
      await page.locator(waiting(13)).waitFor({ timeout: timeLeft() });
      const seen = await page.evaluate(
        () =>
          (globalThis as unknown as { seen: { blank: number; drawn: number } })
            .seen,
      );
      expect(seen).toEqual({ blank: 0, drawn: expect.any(Number) });
      expect(seen.drawn).toBeGreaterThan(0);
    });
  });
});

/** tf's loop restarts while the tab is open, as it does after each merge, and #13 is opened meanwhile. */
describe('The trains tab after the loop restarts', () => {
  const tab = trainsTab(
    repo,
    [12, 13],
    checkout => trainStore(checkout, [feeder(checkout, 12)]),
    waiting(12),
  );
  let page: Page;
  beforeAll(async () => {
    const { checkout, env, stopLoop, url } = tab();
    ({ page } = await openPage('about:blank'));
    await page.clock.install();
    await page.goto(new URL('/trains/', url).href);
    await page.locator(waiting(12)).waitFor({ timeout: 20_000 });
    await page.evaluate(() => Object.assign(globalThis, { opened: true }));
    // A browser gives up on a stream for good once it is answered 503 (#2265).
    const refused = page.waitForResponse(
      answer =>
        new URL(answer.url()).pathname === '/api/machines' &&
        answer.status() === 503,
      { timeout: 20_000 },
    );
    stopLoop();
    await refused;
    await tab().seed({
      'pull-requests/13.json': openPull(
        repo,
        13,
        'issue-13',
        checkout.heads.get(13) ?? '',
      ),
    });
    const loop = await runLoop(checkout.cwd, env);
    whenDone(loop.stop);
    await until(
      async () => (await fetch(new URL('api/system', url))).ok,
      20_000,
    );
  }, 60_000);

  /** The page tries again every few seconds, so nobody has to reload it (#2536). The seconds here are the page's own clock. */
  test('shows what changed, without a reload', async () => {
    await page.clock.runFor(3000);
    await page
      .locator(waiting(13))
      .waitFor({ state: 'attached', timeout: timeLeft() });
    expect(await page.evaluate(() => 'opened' in globalThis)).toBe(true);
  });
});
