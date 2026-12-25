/**
 * The trains tab with more trains open than fit the window. The reader scrolls the trains, and what they look at or
 * press stays theirs as trains come and go (#2633, #2807, #3021).
 */
import { describe, expect, test } from 'vitest';
import { moving } from '../../../utils/browser.ts';
import {
  feeder,
  openPull,
  trainRun,
  trainStore,
} from '../../../utils/train.ts';
import { pushTrain } from '../../../utils/train-git.ts';
import { trainsTab } from '../../../utils/trains-tab.ts';
import { until } from '../../../utils/until.ts';

const repo = 'acme/widgets';
const WAIT_MS = 800;
const RUNNING = { status: 'in_progress', conclusion: null };

const waiting = (pull: number) => `section.apart li.cell[data-pull="${pull}"]`;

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

  /** When a train above another went, the redraw turned its card into the next train's, so a reader's focus and press moved on to a train they had not picked (#3021, #3396). */
  test('a train that goes leaves the reader on the train they were on', async () => {
    const { checkout, page, seed } = tab();
    const [gone, kept] = [trainOf(2), trainOf(3)];
    const lane = (branch: string) =>
      page.locator(`section.lane[data-branch="${branch}"]`);
    await lane(kept).locator('header a.branch').focus({ timeout: WAIT_MS });
    await seed({
      'pull-requests/43.json': openPull(
        repo,
        43,
        gone,
        checkout.heads.get(23) ?? '',
        { state: 'closed', closedAt: '2026-12-14T01:00:00Z' },
      ),
    });
    await lane(gone).waitFor({ state: 'detached', timeout: WAIT_MS });
    expect(
      await page.evaluate(() =>
        document.activeElement
          ?.closest('section.lane')
          ?.getAttribute('data-branch'),
      ),
    ).toBe(kept);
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
