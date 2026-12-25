/**
 * Kevin starts a train for just the pull requests he wants (#2872): he drags a box around their circles or shift-clicks
 * them, then drops them on the trains. The picks are only on screen; the drop asks tf's loop for the train through the
 * review site's /api (#2732). When none can ride, the button that starts a train says why (#3316).
 */
import type { Page } from 'playwright-core';
import { describe, expect, test } from 'vitest';
import { mainRun } from '../../../utils/store.ts';
import {
  feeder,
  openPull,
  trainRun,
  trainStore,
} from '../../../utils/train.ts';
import { git, pushTrain } from '../../../utils/train-git.ts';
import { trainsTab } from '../../../utils/trains-tab.ts';
import { timeLeft } from '../../../utils/until.ts';

const repo = 'acme/widgets';

const picked = (page: Page) =>
  page
    .locator('section.apart li.cell[aria-selected="true"]')
    .evaluateAll(cells => cells.map(cell => cell.dataset.pull));

const newTrain = (page: Page) =>
  page.getByRole('region', { name: 'New train' });

const middle = async (page: Page, selector: string) => {
  const box = await page.locator(selector).boundingBox({ timeout: timeLeft() });
  if (!box) {
    throw new Error(`${selector} is not drawn`);
  }
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};
const circle = (pull: number) => `section.apart li.cell[data-pull="${pull}"]`;

// Drags a box from under the queue's left edge to above its right, so it covers every circle.
const boxAll = async (page: Page) => {
  const queue = await page.locator('section.apart .riders').boundingBox();
  if (!queue) {
    throw new Error('the queue is not drawn');
  }
  await page.mouse.move(queue.x - 4, queue.y + queue.height + 8);
  await page.mouse.down();
  await page.mouse.move(queue.x + queue.width, queue.y + 4, { steps: 3 });
  await page.mouse.up();
};

/** #12's train is testing, #13, #14 and #15 wait for the next one, and #16 conflicts with main. */
describe('Picking pull requests for a train', () => {
  const tab = trainsTab(
    repo,
    [12, 13, 14, 15, 16],
    checkout => {
      const { cwd, heads, main } = checkout;
      const sha = pushTrain(cwd, main, new Map([[12, heads.get(12) ?? '']]));
      return {
        ...trainStore(checkout, [
          ...[12, 13, 14, 15].map(number => feeder(checkout, number)),
          { number: 40, head: 'train', sha },
        ]),
        'pull-requests/16.json': openPull(
          repo,
          16,
          'issue-16',
          heads.get(16) ?? '',
          { mergeable: 'conflicting' },
        ),
        'runs/900.json': trainRun(repo, 900, 'train', sha, {
          status: 'in_progress',
          conclusion: null,
          pullRequests: [40],
        }),
      };
    },
    `${circle(15)} .countdown`,
  );

  /** A box takes every waiting circle it touches, and leaves one no train can take (#2872, #3226). */
  test('a box picks the waiting ones, and shift-click drops one', async () => {
    const { page } = tab();
    await boxAll(page);
    expect(await picked(page)).toEqual(['13', '14', '15']);
    const { x, y } = await middle(page, circle(14));
    await page.keyboard.down('Shift');
    await page.mouse.click(x, y);
    await page.keyboard.up('Shift');
    expect(await picked(page)).toEqual(['13', '15']);
  });

  /** The place to drop them shows only while they are over the trains, so he can change his mind (#2872). */
  test('a new train shows while they are over the trains, and goes when dragged back', async () => {
    const { github, page } = tab();
    const from = await middle(page, circle(13));
    const over = await middle(page, '.board > .trains');
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(over.x, over.y, { steps: 3 });
    expect(await newTrain(page).textContent({ timeout: timeLeft() })).toContain(
      '#13',
    );
    await page.mouse.move(from.x, from.y, { steps: 3 });
    expect(await newTrain(page).count()).toBe(0);
    await page.mouse.up();
    expect(await github.writes()).toEqual([]);
  });

  /** The dropped ones ride a train of their own at once; the one he left out waits (#2872, #2732). */
  test('dropping them starts a train with only them', async () => {
    const { checkout, page } = tab();
    await boxAll(page);
    const left = await middle(page, circle(14));
    await page.keyboard.down('Shift');
    await page.mouse.click(left.x, left.y);
    await page.keyboard.up('Shift');
    const from = await middle(page, circle(15));
    const over = await middle(page, '.board > .trains');
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(over.x, over.y, { steps: 3 });
    await page.mouse.up();
    const head = await checkout.pushed('train-2');
    const riders = git(
      checkout.origin,
      'log',
      '--first-parent',
      '--format=%s',
      `${checkout.main}..${head}`,
    );
    expect(riders.match(/#\d+/g)?.toSorted()).toEqual(['#13', '#15']);
  });
});

/** Nothing to ride: #13 conflicts, #14 and #15 are drafts, no train is open, and main's last run failed. */
describe('The trains tab when no pull request can ride', () => {
  const tab = trainsTab(
    repo,
    [13, 14, 15],
    checkout => {
      const pull = (number: number, fields: Record<string, unknown>) => ({
        [`pull-requests/${number}.json`]: openPull(
          repo,
          number,
          `issue-${number}`,
          checkout.heads.get(number) ?? '',
          fields,
        ),
      });
      return {
        ...trainStore(checkout, []),
        ...pull(13, { mergeable: 'conflicting' }),
        ...pull(14, { draft: true }),
        ...pull(15, { draft: true }),
        'runs/1.json': mainRun(1, checkout.main, { conclusion: 'failure' }),
      };
    },
    circle(15),
  );

  /** A button that can't work says why, counting the circles by the word each shows, so the two never disagree (#3316). */
  test('the button is off and says what holds them', async () => {
    const ask = tab().page.locator('.ask-train');
    expect(await ask.locator('.why').textContent({ timeout: timeLeft() })).toBe(
      'None can ride a train: 1 conflicts, 2 draft.',
    );
    expect(
      await ask.getByRole('button', { name: 'Start a train now' }).isDisabled(),
    ).toBe(true);
  });

  /** With no train the tab says so, and main still stands at the right edge, inside the window (#2567). */
  test('says no train is open, with main still in view', async () => {
    const { page } = tab();
    expect(
      await page
        .locator('.board > .trains')
        .textContent({ timeout: timeLeft() }),
    ).toBe('No train is open.');
    const main = await page.locator('section.main').boundingBox();
    expect((main?.x ?? 0) + (main?.width ?? 0)).toBeGreaterThan(1256);
    expect((main?.x ?? 0) + (main?.width ?? 0)).toBeLessThanOrEqual(1280);
  });

  /** Main's line is red whenever main isn't passing, a fix under way included (#2630, #2408). */
  test('draws main in red once its run failed', async () => {
    const main = tab().page.locator('section.main');
    expect(
      await main.getAttribute('aria-label', { timeout: timeLeft() }),
    ).toMatch(/^main: (?:failing|fixing #\d+)$/);
    const [red = 0, green = 0] = await main.evaluate(line =>
      (getComputedStyle(line).borderLeftColor.match(/\d+/g) ?? []).map(Number),
    );
    expect(red).toBeGreaterThan(green + 50);
  });
});
