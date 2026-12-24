/**
 * The trains tab stays open all day, so it follows tf's loop by itself: each change shows with no reload and no polling
 * (#2536), over the one stream the page already has (#2701), and what the reader is doing survives it (#3021).
 */
import type { Page } from 'playwright-core';
import { beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { moving, openPage } from '../../../utils/browser.ts';
import { runLoop } from '../../../utils/loop.ts';
import {
  feeder,
  openPull,
  trainRun,
  trainStore,
} from '../../../utils/train.ts';
import { pushTrain } from '../../../utils/train-git.ts';
import { trainsTab } from '../../../utils/trains-tab.ts';
import { whenDone } from '../../../utils/when-done.ts';
import { until } from '../../../utils/until.ts';

const repo = 'acme/widgets';
const WAIT_MS = 800;
const RUNNING = { status: 'in_progress', conclusion: null };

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
      .waitFor({ state: 'attached', timeout: WAIT_MS });
    const paths = await asked(page);
    expect(paths.filter(path => path === '/api/system').length).toBe(1);
    expect(paths).not.toContain('/api/system/stream');
  });

  /** A redraw used to replace the button under the reader's finger, and the press was lost (#3017, #3021). */
  test('a redraw keeps the button the reader is on, and its focus', async () => {
    const { page } = tab();
    const button = page.getByRole('button', { name: 'Start a train now' });
    await button.focus({ timeout: WAIT_MS });
    const held = await button.evaluateHandle(element => element);
    await opens(15);
    await page
      .locator(waiting(15))
      .waitFor({ state: 'attached', timeout: WAIT_MS });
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
      await page.locator(waiting(13)).waitFor({ timeout: WAIT_MS });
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
      .waitFor({ state: 'attached', timeout: WAIT_MS });
    expect(await page.evaluate(() => 'opened' in globalThis)).toBe(true);
  });
});

const LANES = Array.from({ length: 6 }, (_, index) => index);

/** Six trains of one pull request each, more than the window is tall. #13 and #14 wait. */
describe('More trains than fit the window', () => {
  const trainOf = (index: number) =>
    index === 0 ? 'train' : `split-${60 + index}-a`;
  const tab = trainsTab(
    repo,
    [...LANES.map(index => 21 + index), 13, 14],
    checkout => {
      const { cwd, heads, main } = checkout;
      const trains = LANES.map(index => {
        const rider = 21 + index;
        const head = trainOf(index);
        const riders = new Map([[rider, heads.get(rider) ?? '']]);
        return {
          number: 41 + index,
          head,
          sha: pushTrain(cwd, main, riders, head),
        };
      });
      return {
        ...trainStore(checkout, [
          ...LANES.map(index => feeder(checkout, 21 + index)),
          feeder(checkout, 13),
          ...trains,
        ]),
        ...Object.fromEntries(
          trains.map(({ number, head, sha }) => [
            `runs/${900 + number}.json`,
            trainRun(repo, 900 + number, head, sha, RUNNING),
          ]),
        ),
      };
    },
    `section.lane[data-branch="${trainOf(LANES.length - 1)}"]`,
  );
  const box = async (selector: string) => {
    const found = await tab()
      .page.locator(selector)
      .boundingBox({ timeout: WAIT_MS });
    if (!found) {
      throw new Error(`${selector} is not drawn`);
    }
    return found;
  };
  const scrolled = () =>
    tab()
      .page.locator('.board > .trains')
      .evaluate(trains => trains.scrollTop);

  /** The queue and main stay in view while the trains scroll, with one scrollbar and not the page's beside it (#2633, #2881). */
  test('the wheel scrolls the trains and nothing else, and a change keeps the place', async () => {
    const { checkout, page, seed } = tab();
    const [main, start, trains] = [
      await box('section.main'),
      await box('.ask-train'),
      await box('.board > .trains'),
    ];
    await page.mouse.move(trains.x + 200, trains.y + 200);
    await page.mouse.wheel(0, 150);
    await until(async () => (await scrolled()) === 150, WAIT_MS);
    await seed({
      'pull-requests/14.json': openPull(
        repo,
        14,
        'issue-14',
        checkout.heads.get(14) ?? '',
        { draft: true },
      ),
    });
    await page
      .locator(waiting(14))
      .waitFor({ state: 'attached', timeout: WAIT_MS });
    expect(await scrolled()).toBe(150);
    expect(await box('section.main')).toEqual(main);
    expect(await box('.ask-train')).toEqual(start);
    expect(
      await page.evaluate(() => {
        const root = document.scrollingElement ?? document.documentElement;
        return root.scrollHeight - root.clientHeight;
      }),
    ).toBe(0);
  });

  /** A circle flies to its train as a copy above the board. Scrolled meanwhile, it used to land where the train had been (#2807). */
  test('a circle that boards during a scroll lands on its train', async () => {
    const { checkout, page, seed } = tab();
    await moving(page);
    const { cwd, heads, main } = checkout;
    const riders = [21, 13].map(
      number => [number, heads.get(number) ?? ''] as const,
    );
    const sha = pushTrain(cwd, main, new Map(riders));
    await seed({
      'pull-requests/41.json': openPull(repo, 41, 'train', sha),
      'runs/980.json': trainRun(repo, 980, 'train', sha, RUNNING),
    });
    const flight = page.locator('.board > .flight[data-pull="13"]');
    // Looks on every frame: a locator's own retries grow up to half a second apart.
    await page.waitForFunction(
      () => {
        const copy = document.querySelector('.board > .flight[data-pull="13"]');
        const motions = copy?.getAnimations() ?? [];
        for (const motion of motions) {
          motion.pause();
        }
        return motions.length > 0;
      },
      undefined,
      { timeout: WAIT_MS },
    );
    await page.locator('.board > .trains').evaluate(async trains => {
      trains.scrollTop = 0;
      // The page hears of a scroll on its next frame.
      await new Promise(resolve => {
        requestAnimationFrame(() => requestAnimationFrame(resolve));
      });
    });
    await flight.evaluate(copy => {
      for (const motion of copy.getAnimations()) {
        motion.currentTime =
          Number(motion.effect?.getComputedTiming().endTime) - 1;
      }
    });
    const flying = await box('.board > .flight[data-pull="13"]');
    const seat = await box(
      'section.lane[data-branch="train"] li.cell[data-pull="13"]',
    );
    expect(flying.x).toBeCloseTo(seat.x, 0);
    expect(flying.y).toBeCloseTo(seat.y, 0);
  });
});
