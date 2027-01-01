/**
 * The review tab deals the flags as a deck: one card at a time (#1473), a pull request's flags together (#2590), and
 * nothing that counts them, as it is a feed to dip into rather than an inbox to clear (#1501, #1505).
 */
import type { Page } from 'playwright-core';
import { beforeEach, describe, expect, test } from 'vitest';
import { addressOf, openPage, ready } from '../../../utils/browser.ts';
import { runLoop } from '../../../utils/loop.ts';
import { reviewSite } from '../../../utils/mod-tab.ts';
import {
  cardOf,
  type Flag,
  landFlags,
  openReview,
  writeFlag,
} from '../../../utils/review-tab.ts';
import { until } from '../../../utils/until.ts';
import { whenDone } from '../../../utils/when-done.ts';

const flag = (severity: number, comment: string, source: string): Flag => ({
  level: severity,
  comment,
  source,
});

// Named so that neither their names nor their levels alone give the order they are dealt in.
const FLAGS = {
  aa01: { ...flag(0, 'Already read.', 'issue #30'), reviewed: true },
  bb02: flag(4, 'For the record.', 'issue #10'),
  cc03: flag(1, 'Could lose work.', 'issue #20'),
  dd04: flag(3, 'A known gap.', 'issue #20'),
  ee05: flag(2, 'A guess.', 'issue #10'),
  ff06: flag(0, 'Changes a machine.', 'issue #10'),
};
const DEALT = ['ff06', 'ee05', 'bb02', 'cc03', 'dd04', 'aa01'];

const hashOf = async (page: Page) => (await addressOf(page)).hash.slice(1);
const shows = (page: Page, comment: string) =>
  cardOf(page).getByText(comment).waitFor();
const step = (page: Page, name: 'next' | 'previous') =>
  page.getByRole('button', { name });
const level = (page: Page, name: string) =>
  page.getByRole('button', { name, exact: true });

/** Six flags of three pull requests, one of them read already. */
describe('The review tab', () => {
  const site = reviewSite({}, { prepare: cwd => landFlags(cwd, FLAGS) });
  let page: Page;
  beforeEach(async () => {
    page = await openReview(site().url);
  }, 60_000);

  /** Kevin reads one change at a time, the most pressing first (#2590). The deck once wrapped round at its ends (#1473). */
  test("The arrow keys deal a pull request's flags together, the most severe first and those already read last", async () => {
    const dealt = [await hashOf(page)];
    for (const _ of DEALT.slice(1)) {
      await page.keyboard.press('ArrowRight');
      dealt.push(await hashOf(page));
    }
    expect(dealt).toEqual(DEALT);
    await page.keyboard.press('ArrowRight');
    await shows(page, 'Already read.');
    expect(await hashOf(page)).toBe('aa01');
    await page.keyboard.press('ArrowLeft');
    await shows(page, 'A known gap.');
    expect(await cardOf(page).count()).toBe(1);
  });

  /** The same steps for a mouse. At either end the arrow that leads nowhere is off (#1473). */
  test('The arrow buttons step too, and are off at the ends', async () => {
    expect(await step(page, 'previous').isDisabled()).toBe(true);
    await step(page, 'next').click();
    await shows(page, 'A guess.');
    await step(page, 'previous').click();
    await shows(page, 'Changes a machine.');
    await page.goto(`${site().url}#aa01`);
    await shows(page, 'Already read.');
    expect(await step(page, 'next').isDisabled()).toBe(true);
  });

  /** Counts such as "3 open" or "1 / 295" made it read as a backlog (#1501, #1505). Skip did nothing the arrows don't (#1946). */
  test('The page counts nothing, and a card has no Skip', async () => {
    const text = (await page.locator('body').textContent()) ?? '';
    expect(text).not.toMatch(/\b\d+ (?:open|unreviewed|reviewed|at level)\b/);
    expect(text).not.toMatch(/\b\d+ ?(?:\/|of) ?\d+\b/);
    expect(await page.getByRole('button', { name: 'Skip' }).count()).toBe(0);
  });

  /** Kevin works one level at a time (#2589). Only the levels that have flags get a button, and none has a count (#2608). */
  test("A level's button leaves only its cards for the arrows, and All brings back the rest", async () => {
    expect(await page.locator('.levels button').allTextContents()).toEqual([
      'All',
      'L0',
      'L1',
      'L2',
      'L3',
      'L4',
    ]);
    await level(page, 'L0').click();
    expect(await level(page, 'L0').getAttribute('aria-pressed')).toBe('true');
    await page.keyboard.press('ArrowRight');
    await shows(page, 'Already read.');
    await level(page, 'All').click();
    await page.keyboard.press('ArrowLeft');
    await shows(page, 'A known gap.');
  });

  /** A link in the chat or an issue may name a flag of any level, so it opens over the level he had picked (#2589). */
  test('A link to a flag of another level brings back all of them', async () => {
    await level(page, 'L1').click();
    await shows(page, 'Could lose work.');
    await page.goto(`${site().url}#bb02`);
    await shows(page, 'For the record.');
    expect(await level(page, 'All').getAttribute('aria-pressed')).toBe('true');
  });

  /** A reload, a shared link, and the browser's back and forward all land on the card Kevin was on (#1947). */
  test('The address names the card, through back, forward and a reload', async () => {
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await page.goBack();
    await shows(page, 'A guess.');
    await page.goForward();
    await shows(page, 'For the record.');
    await page.reload();
    await shows(page, 'For the record.');
    expect(await hashOf(page)).toBe('bb02');
  });
});

/** Nothing is flagged until an agent writes a file. */
describe('With no flags', () => {
  const site = reviewSite({});
  let page: Page;
  beforeEach(async () => {
    ({ page } = await openPage(site().url));
    await ready(page, page.getByText('No review files in .tf/review/.'));
  }, 60_000);

  /** Agents write flags while Kevin has the page open (#1482). */
  test('A flag written while the page is open shows without a reload', async () => {
    writeFlag(site().cwd, 'ab12', flag(3, 'Shows by itself.', 'issue #40'));
    await shows(page, 'Shows by itself.');
  });
});

/** tf can't read the flags, as when one of them isn't a file it understands. */
describe('With flags tf cannot read', () => {
  const site = reviewSite({}, { prepare: cwd => landFlags(cwd, FLAGS) });
  let page: Page;
  beforeEach(async () => {
    ({ page } = await openPage(site().url, opened =>
      opened.route('**/api/reviews', route =>
        route.fulfill({ status: 500, json: { error: 'no such flag' } }),
      ),
    ));
    await ready(page, page.locator('#reviews').getByText('no such flag'));
    await page.unroute('**/api/reviews');
  }, 60_000);

  /** The reason stands where the cards would be, and the next flag written has the page read them again (#1474, #1482). */
  test('The page says why, and deals them once it can', async () => {
    writeFlag(site().cwd, 'ab14', flag(0, 'Written since.', 'issue #5'));
    await cardOf(page).waitFor();
    expect(await page.locator('#reviews').textContent()).not.toContain(
      'no such flag',
    );
  });

  /** A flag that was put right tells the page nothing, so coming back to the tab has it ask again (#2182). */
  test('Coming back to the tab reads them again', async () => {
    const tab = (name: string) =>
      page.locator('nav.pages').getByRole('link', { name, exact: true });
    await tab('mod').click();
    await tab('review').click();
    await cardOf(page).waitFor();
  });
});

/** tf's loop restarts on every new build of itself, with agents at work and the page open (#3221). */
describe('With tf restarting', () => {
  const site = reviewSite({});
  let page: Page;
  beforeEach(async () => {
    const { cwd, loop, url } = site();
    ({ page } = await openPage(url));
    await ready(page, page.getByText('No review files in .tf/review/.'));
    loop.stop();
    const running = async () =>
      (await fetch(new URL('api/reviews', url)).catch(() => undefined))?.ok;
    await until(async () => !(await running()), 20_000);
    writeFlag(cwd, 'ab13', flag(3, 'Written meanwhile.', 'issue #41'));
    whenDone((await runLoop(cwd, loop.env)).stop);
    await until(async () => (await running()) === true, 20_000);
  }, 60_000);

  /** The new loop has read the flag by the time it answers, so nothing it says later tells the page of it (#3396). */
  test('A flag written meanwhile shows without a reload', async () => {
    await shows(page, 'Written meanwhile.');
  });
});

/** The page reads the flags from tf's loop, and has none of its own (#1474). */
describe('With no loop', () => {
  const site = reviewSite({}, { prepare: cwd => landFlags(cwd, FLAGS) });
  let page: Page;
  beforeEach(async () => {
    page = await openReview(site().url);
  }, 60_000);

  /** An empty deck would read as nothing to review. */
  test("The page says tf isn't running", async () => {
    site().loop.stop();
    await expect
      .poll(async () => {
        await page.reload();
        return page.locator('#reviews').textContent();
      })
      .toContain("tf isn't running");
  });
});
