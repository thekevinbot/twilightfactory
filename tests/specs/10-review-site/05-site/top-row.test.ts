/**
 * The row across the top of the review site belongs to the page, above the chat and the tabs. It shows how main is and
 * its buttons work whichever tab Kevin opens first (#2181, #2420, #2735).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Page } from 'playwright-core';
import { beforeEach, describe, expect, test } from 'vitest';
import { openPage } from '../../../utils/browser.ts';
import { openIssue } from '../../../utils/claude.ts';
import { reviewSite } from '../../../utils/mod-tab.ts';
import { SOON_MS } from '../../../utils/until.ts';

const DAY_MS = 86_400_000;

const agent = (cwd: string, name: string, active: boolean) => {
  const files = {
    [`agents/${name}/agent.json`]: { name, cron: '0 3 * * *', active },
    [`.worktrees/agent-${name}/.state/scheduled/agent.json`]: {
      state: 'complete',
      tries: 1,
      due: '2099-12-01T03:00:00.000Z',
    },
  };
  for (const [file, body] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
    writeFileSync(path.join(cwd, file), JSON.stringify(body));
  }
};

const site = reviewSite(openIssue(6, 'Nobody yet'), {
  prepare: cwd => {
    agent(cwd, 'nightly', true);
    agent(cwd, 'resting', false);
  },
});

const bar = (page: Page) => page.locator('header.status-bar');
const popover = (page: Page) => bar(page).locator('.pane-popover');
const button = (page: Page, name: string) =>
  bar(page).getByRole('button', { name });
const scheduled = (page: Page, name: string) =>
  popover(page).locator('.scheduled-agent', { hasText: name });
const boxOf = async (page: Page, selector: string) => {
  const box = await page.locator(selector).boundingBox();
  if (!box) {
    throw new Error(`${selector} is not drawn`);
  }
  return box;
};

// The time to the next 03:00 UTC, as a share of the day between two runs.
const shareOfDayLeft = () => {
  const now = new Date();
  const next = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate(),
    3,
  );
  return ((next - now.getTime() + DAY_MS) % DAY_MS) / DAY_MS;
};

/** The mod tab draws the same pane, so the row once came with it alone. */
describe.each([
  ['files', '.explorer-folders-view'],
  ['trains', '#trains'],
  [
    'system',
    '#system:has([data-machine="train"] svg):has([data-machine="system"] svg)',
  ],
])('Opened on the %s tab', (name, content) => {
  let page: Page;
  beforeEach(async () => {
    ({ page } = await openPage(new URL(`${name}/`, site().url).href));
    await bar(page).getByText('🟢').waitFor({ timeout: 20_000 });
    await page.locator(content).waitFor({ timeout: 20_000 });
    // The files tab loads behind whichever tab is open, and holds up a click made meanwhile.
    await page
      .locator('.explorer-folders-view')
      .waitFor({ state: 'attached', timeout: 20_000 });
    page.setDefaultTimeout(SOON_MS);
  }, 60_000);

  /** The tabs come right under the row, with no title or drawing between (#2178). */
  test('The row spans the page above the chat, with the tabs right under it', async () => {
    const row = await boxOf(page, 'header.status-bar');
    const chat = await boxOf(page, '.chat');
    const tabs = await boxOf(page, 'nav.pages');
    expect([row.x, row.y, row.width]).toEqual([
      0,
      0,
      page.viewportSize()?.width,
    ]);
    expect(chat.y).toBeGreaterThanOrEqual(row.height);
    expect(tabs.y - row.height).toBeLessThan(5);
  });

  /** Opening the scheduled agents once switched the page to the mod tab, and the other buttons did nothing (#2420, #2735). */
  test('Each button opens its view and leaves the tab open', async () => {
    await bar(page).locator('[data-action="status"]').click();
    await popover(page).getByText('trigger plain run').waitFor();
    await button(page, 'settings').click();
    await popover(page).getByRole('switch', { name: 'auto-pickup' }).waitFor();
    await button(page, 'scheduled agents').click();
    await scheduled(page, 'nightly').click();
    expect(new URL(page.url()).pathname).toBe(`/${name}/`);
    expect(await page.locator('nav.pages [aria-current]').textContent()).toBe(
      name,
    );
    expect(await page.locator(`.tab[data-tab="${name}"]`).isVisible()).toBe(
      true,
    );
  });
});

/** The list hangs from the robot at the top right, over whatever the tab shows. */
describe('The scheduled agents', () => {
  let page: Page;
  let before: { y: number };
  beforeEach(async () => {
    ({ page } = await openPage(new URL('mod/', site().url).href));
    await page.locator('.issue-row[data-number="6"]').waitFor({
      timeout: 20_000,
    });
    page.setDefaultTimeout(SOON_MS);
    before = await boxOf(page, '.issue-row[data-number="6"]');
    await button(page, 'scheduled agents').click();
    await scheduled(page, 'nightly').waitFor();
  }, 60_000);

  /** It used to push the page down by its own height, so what Kevin was about to click moved (#2621). */
  test('Their list floats over the page and moves nothing', async () => {
    const tabs = await boxOf(page, 'nav.pages');
    const row = await boxOf(page, '.issue-row[data-number="6"]');
    const list = await boxOf(page, 'header.status-bar .pane-popover');
    expect(row.y).toBe(before.y);
    expect(list.y + list.height).toBeGreaterThan(tabs.y);
  });

  /** Kevin leaves a list the ways any menu closes (#2621). */
  test('Escape closes the list, and so does a click outside it', async () => {
    const robot = button(page, 'scheduled agents');
    await page.keyboard.press('Escape');
    await popover(page).waitFor({ state: 'hidden' });
    expect(await robot.getAttribute('aria-expanded')).toBe('false');
    await robot.click();
    await scheduled(page, 'nightly').waitFor();
    await page.locator('.chat h2').click();
    await popover(page).waitFor({ state: 'hidden' });
    expect(await robot.getAttribute('aria-expanded')).toBe('false');
  });

  /** The ring empties over the day between two runs, so how soon an agent runs shows without reading a date (#2952). */
  test('Each has a clock to its next run, but one turned off has none', async () => {
    const clock = scheduled(page, 'nightly').locator('.countdown');
    expect(await clock.getAttribute('aria-label')).toMatch(
      /^the next run starts in \d+[mh]$/,
    );
    const left = await clock.evaluate(each =>
      getComputedStyle(each).getPropertyValue('--left'),
    );
    expect(Number(left)).toBeCloseTo(shareOfDayLeft(), 1);
    await scheduled(page, 'resting').waitFor();
    expect(await scheduled(page, 'resting').locator('.countdown').count()).toBe(
      0,
    );
  });
});
