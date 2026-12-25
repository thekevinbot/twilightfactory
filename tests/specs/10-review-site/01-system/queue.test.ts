/**
 * The system tab charts the queue (#3245): how many pull requests were open, how many were opened and how many landed,
 * per bucket of the zoom (#3214). Kevin compared two nights by those numbers, so the chart answers whether the queue is
 * shrinking or growing, and why.
 */
import type { Page } from 'playwright-core';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { ready } from '../../../utils/browser.ts';
import {
  chart,
  HOUR,
  local,
  systemTab,
  thisHour,
} from '../../../utils/system-tab.ts';
import { openPull } from '../../../utils/train.ts';
import { warmLoop } from '../../../utils/warm-loop.ts';

const repo = 'acme/widgets';
const tf = warmLoop(repo);
const MINUTE = 60_000;
const top = thisHour();
const iso = (at: number) => new Date(at).toISOString();

const pull = (
  number: number,
  head: string,
  opened: number,
  closed?: { at: number; merged: boolean },
) => ({
  [`pull-requests/${number}.json`]: openPull(
    repo,
    number,
    head,
    `${number}`.padEnd(40, '0'),
    {
      createdAt: iso(opened),
      updatedAt: iso(closed?.at ?? opened),
      ...(closed ? { state: closed.merged ? 'merged' : 'closed' } : {}),
      ...(closed ? { closedAt: iso(closed.at) } : {}),
      ...(closed?.merged ? { mergedAt: iso(closed.at) } : {}),
    },
  ),
});

/**
 * Over the last three local hours one pull request was opened and stays open, two more were opened an hour later, and of
 * those one landed and one closed unmerged. A split train's pull request came and went beside them.
 */
describe('The queue chart', () => {
  let page: Page;
  let stop: () => void;
  beforeEach(async () => {
    const { cwd, env, seed } = tf();
    await seed({
      ...pull(31, 'issue-31', top - 3 * HOUR + 5 * MINUTE),
      ...pull(32, 'issue-32', top - 2 * HOUR + 10 * MINUTE, {
        at: top - HOUR + 20 * MINUTE,
        merged: true,
      }),
      ...pull(33, 'issue-33', top - 2 * HOUR + 20 * MINUTE, {
        at: top - HOUR + 30 * MINUTE,
        merged: false,
      }),
      ...pull(34, 'split-12-a', top - 2 * HOUR + 15 * MINUTE, {
        at: top - HOUR + 25 * MINUTE,
        merged: true,
      }),
    });
    ({ page, stop } = await systemTab(cwd, env));
    await ready(page, page.locator('#system button[data-zoom="hour"]'));
  }, 60_000);
  afterEach(() => stop());

  /** tf's own train, split and fork branches are no part of the queue, so the split train counts nowhere (#3245). */
  test('counts open, opened and landed pull requests per hour, without tf train branches, reading nothing from GitHub', async () => {
    await page.locator('#system button[data-zoom="hour"]').click();
    await expect
      .poll(() => chart(page, 'data-metric="queue"'), { interval: 20 })
      .toBe(
        `queue per hour: ${[
          `${local(top - 3 * HOUR)} open 1 opened 1 landed 0`,
          `${local(top - 2 * HOUR)} open 3 opened 2 landed 0`,
          `${local(top - HOUR)} open 1 opened 0 landed 1`,
          `${local(top)} open 1 opened 0 landed 0`,
        ].join('; ')}`,
      );
    expect(
      (await tf().github.requests()).filter(({ method }) => method === 'GET'),
    ).toEqual([]);
  });
});
