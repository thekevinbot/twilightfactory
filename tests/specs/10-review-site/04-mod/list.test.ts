/**
 * The mod tab draws tf's status row and issue list as the terminal pane does: the same columns, labels, order, colours
 * and epics (#2103). The status row sits across the top of the page, over the chat and the pane (#2181).
 */
import type { Page } from 'playwright-core';
import { describe, expect, test } from 'vitest';
import { boxOf, chatOf } from '../../../utils/chat-site.ts';
import { openIssue, repo } from '../../../utils/claude.ts';
import { modTab, ringed, rowNumbers, rowOf } from '../../../utils/mod-tab.ts';
import { mainRun } from '../../../utils/store.ts';
import { openPull } from '../../../utils/train.ts';

const SHA = 'a'.repeat(40);

const pull = (number: number, issue: number) => ({
  [`pull-requests/${number}.json`]: openPull(
    repo,
    number,
    `issue-${issue}`,
    SHA,
    { fixes: [issue], autoMerge: true },
  ),
});

// Main's newest run failed and #7 fixes it, with its agent at work. tf asks Kevin about #8, which has a pull request,
// and nobody has started #6. Epic #9 has #10 in review, #11 done and #14 blocked by GitHub.
const files = (head: string) => ({
  'runs/2.json': mainRun(2, head, { conclusion: 'failure' }),
  ...openIssue(6, 'Nobody yet'),
  ...openIssue(7, 'Main fails', { labels: ['red', 'claim'] }),
  ...openIssue(8, 'Asks Kevin', {
    comments: [
      {
        id: 1,
        kind: 'comment',
        author: 'thekevinbot',
        body: 'Which one?\n\n<!-- tf:asked -->',
        url: `https://github.com/${repo}/issues/8#issuecomment-1`,
        createdAt: '2026-12-14T01:00:00Z',
      },
    ],
  }),
  ...pull(13, 8),
  ...openIssue(9, 'An epic'),
  ...openIssue(10, 'In review', { parent: 9 }),
  ...pull(12, 10),
  ...openIssue(11, 'Done already', {
    parent: 9,
    state: 'closed',
    stateReason: 'completed',
    closedAt: '2026-12-14T00:00:00Z',
  }),
  ...openIssue(14, 'Stuck one', { parent: 9 }),
  ...pull(15, 14),
  'merge-states.json': {
    pullRequests: [
      {
        number: 15,
        head: SHA,
        mergeStateStatus: 'BLOCKED',
        blockedSince: '2026-12-14T00:00:00Z',
      },
    ],
  },
});

const look = async (page: Page, number: number, cell: string) => {
  const found = rowOf(page, number).locator(cell);
  return {
    text: await found.textContent(),
    tone: ((await found.getAttribute('class')) ?? '').split(' ').slice(1),
  };
};

/** One loop for every test here, and a fresh page for each. */
describe('The mod tab', () => {
  const tab = modTab(
    files,
    '.mod-pane .issue-row[data-number="7"] .emoji:text("🤖")',
  );

  /** Main's word would crowd the row, so it waits in a tooltip on the dot, which a touch of the mouse shows (#2185). */
  test('The status row says how main is by its icon and dot, and in words on hover', async () => {
    const { page } = tab();
    const status = page.locator('header.status-bar .status-row');
    expect(await status.locator('.emoji').textContent()).toBe('🟠');
    expect(await status.locator('.dot').textContent()).toBe('◯');
    expect(await status.locator('.dot').getAttribute('class')).toContain(
      'tone-error',
    );
    expect(await status.locator('button').allTextContents()).toEqual([
      'release',
      '🤖',
      '⚙',
    ]);
    const tooltip = status.getByRole('tooltip', { includeHidden: true });
    expect(await tooltip.isVisible()).toBe(false);
    await status.locator('.dot').hover();
    await tooltip.waitFor();
    expect(await tooltip.textContent()).toBe('fixing #7');
  });

  /** The newest issue comes first, and an epic counts its closed issues beside its title (#2103). */
  test('The list shows open issues newest first, under a header', async () => {
    const { page } = tab();
    expect(
      await page.locator('.mod-pane .list-header span').allTextContents(),
    ).toEqual(['Issue', 'PR']);
    expect(await rowNumbers(page)).toEqual([9, 8, 7, 6]);
    expect(await rowOf(page, 9).locator('.title').textContent()).toBe(
      '#9 An epic (1/3)',
    );
  });

  /** The icon and the dot's colour are what Kevin scans for, so they match the terminal's (#2103, #2123). */
  test('Each row leads with its icon and dot and ends with its pull request', async () => {
    const { page } = tab();
    expect(await look(page, 8, '.emoji')).toEqual({ text: '🙋', tone: [] });
    expect(await look(page, 8, '.dot')).toEqual({
      text: '●',
      tone: ['tone-warning'],
    });
    expect((await look(page, 8, '.pr')).text).toBe('#13');
    expect((await look(page, 6, '.emoji')).text).toBe('');
    expect(await look(page, 6, '.dot')).toEqual({ text: '◯', tone: ['dim'] });
    expect((await look(page, 6, '.pr')).text).toBe('');
    expect((await look(page, 7, '.dot')).text).toMatch(/^[◐◓◑◒]$/);
  });

  /** An epic hides its issues until asked, and the closed ones until asked again, so the list stays short (#2103). */
  test('An epic opens to its open issues, then to its closed ones', async () => {
    const { page } = tab();
    const mark = rowOf(page, 9).locator('.disclosure');
    expect(await mark.textContent()).toBe('▸');
    await mark.click();
    expect(await mark.textContent()).toBe('▾');
    expect(await rowNumbers(page)).toEqual([9, 10, 14, 8, 7, 6]);
    expect(await look(page, 10, '.emoji')).toEqual({ text: '🏷️', tone: [] });
    expect((await look(page, 10, '.dot')).tone).toEqual(['dim']);
    expect((await look(page, 14, '.pr')).text).toBe('#15 stuck');
    const toggle = page.locator('.mod-pane .closed-toggle');
    expect(await toggle.textContent()).toBe('show 1 closed');
    await toggle.click();
    expect(await toggle.textContent()).toBe('hide 1 closed');
    expect(await rowNumbers(page)).toEqual([9, 10, 11, 14, 8, 7, 6]);
    expect(await look(page, 11, '.emoji')).toEqual({
      text: '✅',
      tone: ['dim'],
    });
  });

  /** The toggle is a stop for the arrows too, so the closed ones are in reach without the mouse (#2104). */
  test("Enter on an epic's toggle shows its closed issues, and hides them again", async () => {
    const { page } = tab();
    await chatOf(page).getByRole('textbox').focus();
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('e');
    await page.keyboard.press('ArrowDown');
    expect(await ringed(page)).toEqual(['closed:9']);
    await page.keyboard.press('Enter');
    expect(await rowNumbers(page)).toEqual([9, 10, 11, 14, 8, 7, 6]);
    await page.keyboard.press('Enter');
    expect(await rowNumbers(page)).toEqual([9, 10, 14, 8, 7, 6]);
  });

  /** The site has no page for a pull request, so its number goes to GitHub, beside the site and not instead of it (#2107, #2647). */
  test("A row's pull request opens on GitHub in a new tab and leaves the list", async () => {
    const { page } = tab();
    await page
      .context()
      .route('https://github.com/**', route =>
        route.fulfill({ contentType: 'text/html', body: '<p>github</p>' }),
      );
    const popup = page.waitForEvent('popup');
    await rowOf(page, 8).locator('.pr a').click();
    expect((await popup).url()).toBe(`https://github.com/${repo}/pull/13`);
    expect(await rowNumbers(page)).toEqual([9, 8, 7, 6]);
  });

  /** Kevin wants tf's status over everything, and the chat and the pane side by side under it (#2122, #2181). */
  test('The status row spans the page, over the chat and the pane beside it', async () => {
    const { page } = tab();
    const bar = await boxOf(page.locator('header.status-bar'));
    const chat = await boxOf(page.locator('.chat'));
    const pane = await boxOf(page.locator('section.pane[aria-label="tf"]'));
    expect([bar.x, bar.y, bar.width]).toEqual([
      0,
      0,
      page.viewportSize()?.width,
    ]);
    expect(chat.y).toBeGreaterThanOrEqual(bar.y + bar.height);
    expect(pane.y).toBeGreaterThanOrEqual(bar.y + bar.height);
    expect(pane.x).toBeGreaterThanOrEqual(chat.x + chat.width);
  });

  /** The PR column and the layout buttons once sat flush against the right edge (#2873). */
  test('The list keeps the same space on its right as on its left', async () => {
    const { page } = tab();
    const edge = await boxOf(page.locator('[data-chat-resize]'));
    const pane = await boxOf(page.locator('section.pane[aria-label="tf"]'));
    const row = await boxOf(rowOf(page, 8));
    const left = Math.round(row.x - edge.x);
    const gap = async (selector: string) => {
      const box = await boxOf(page.locator(selector));
      return Math.round(pane.x + pane.width - box.x - box.width);
    };
    expect(left).toBeGreaterThan(0);
    expect([
      await gap('.mod-pane .issue-row[data-number="8"] .pr'),
      await gap('.mod-pane .list-header .pr-header'),
      await gap('.mod-pane .pane-layouts button[data-layout="board"]'),
    ]).toEqual([left, left, left]);
  });
});
