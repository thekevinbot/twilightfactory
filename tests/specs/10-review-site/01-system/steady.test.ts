/**
 * The system tab follows tf as it works, and what hasn't changed stays as it is. Every change of a machine once rebuilt
 * the whole tab and drew all its charts again, which held up clicks on the rest of the page (#3396).
 */
import type { Page } from 'playwright-core';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { ready } from '../../../utils/browser.ts';
import { systemTab } from '../../../utils/system-tab.ts';
import { openPull } from '../../../utils/train.ts';
import { warmLoop } from '../../../utils/warm-loop.ts';

const repo = 'acme/widgets';
const tf = warmLoop(repo);
const pull = (number: number) => ({
  [`pull-requests/${number}.json`]: openPull(
    repo,
    number,
    `issue-${number}`,
    `${number}`.padEnd(40, '0'),
  ),
});

/** One pull request is open, and Kevin has a zoom button in focus. */
describe('A pull request opened while the tab is open', () => {
  let page: Page;
  let stop: () => void;
  const counted = () =>
    page.locator('#system .count[data-kind="pull requests"] dl').textContent();
  beforeEach(async () => {
    const { cwd, env, seed } = tf();
    await seed(pull(31));
    ({ page, stop } = await systemTab(cwd, env));
    await page.locator('#system button[data-zoom="day"]').waitFor();
    await ready(
      page,
      page.locator('#system figure[data-machine="system"] svg'),
    );
    await page.locator('#system button[data-zoom="day"]').focus();
  }, 60_000);
  afterEach(() => stop());

  /** With the tab rebuilt, his next key press went nowhere. */
  test('Shows in the counts, and leaves the focus on the zoom button', async () => {
    const before = await counted();
    await tf().seed(pull(32));
    await expect.poll(counted, { interval: 20 }).not.toBe(before);
    expect(
      await page.evaluate(() =>
        document.activeElement?.getAttribute('data-zoom'),
      ),
    ).toBe('day');
  });
});
