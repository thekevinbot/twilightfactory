/**
 * The mod tab reads tf's loop again every few seconds and whenever tf's machines move. A read that brings nothing new
 * leaves the pane alone: each one used to rewrite it, and a selection or a focused row was lost (#2249). A read that
 * fails says so under ERROR, as the terminal's does (#2152).
 */
import type { Page } from 'playwright-core';
import { beforeEach, describe, expect, test } from 'vitest';
import { calm } from '../../../utils/browser.ts';
import { openIssue } from '../../../utils/claude.ts';
import {
  modTab,
  openDrawn,
  rowNumbers,
  rowOf,
} from '../../../utils/mod-tab.ts';
import { until } from '../../../utils/until.ts';

const FILES = {
  ...openIssue(5, 'Another'),
  ...openIssue(6, 'Nobody yet', { body: 'Some text to select.' }),
};
const READY = '.mod-pane .issue-row[data-number="6"]';

const selected = (page: Page) =>
  page.evaluate(() => String(globalThis.getSelection()));

/** The page's clock is the test's, so the next read comes at once and not in three seconds. */
describe('A read that brings nothing new', () => {
  const tab = modTab(FILES, READY);
  beforeEach(async () => {
    const { page } = tab();
    await page.clock.install();
    await page.reload();
    await page.locator(READY).waitFor({ timeout: 20_000 });
    await calm(page);
  }, 60_000);

  // Whether the page read the pane again and drew it: only then does it ask once more. It sets each read's timer once
  // the one before is drawn, so its clock goes on until both are out.
  const readAgain = (page: Page) => {
    let asked = 0;
    page.on('request', request => {
      asked += Number(new URL(request.url()).pathname === '/api/pane');
    });
    return until(async () => {
      await page.clock.fastForward(3000);
      return asked >= 2;
    });
  };

  /** With an issue open, which is read again along with the pane. */
  describe('An open issue', () => {
    beforeEach(() => openDrawn(tab().page, 6), 60_000);

    /** The text Kevin is copying stays selected. */
    test('It keeps the text selected in it', async () => {
      const { page } = tab();
      await page
        .locator('.mod-pane .issue-view .markdown p', {
          hasText: 'Some text to select.',
        })
        .selectText();
      expect(await selected(page)).toBe('Some text to select.');
      const again = page.waitForResponse('**/api/issue?*');
      expect(await readAgain(page)).toBe(true);
      await again;
      expect(await selected(page)).toBe('Some text to select.');
    });
  });

  /** Kevin's next key still goes to the row he tabbed to. */
  test('It keeps the focus on a row and changes nothing in the pane', async () => {
    const { page } = tab();
    await rowOf(page, 6).focus();
    const changes = await page.locator('.mod-pane').evaluateHandle(pane => {
      const seen: string[] = [];
      new MutationObserver(all => {
        seen.push(...all.map(({ type }) => type));
      }).observe(pane, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
      });
      return seen;
    });
    expect(await readAgain(page)).toBe(true);
    expect(await changes.jsonValue()).toEqual([]);
    expect(
      await rowOf(page, 6).evaluate(row => row === document.activeElement),
    ).toBe(true);
  });
});

/** The pane keeps the issues tf last read, and says under ERROR what went wrong. */
describe('A read that fails', () => {
  const tab = modTab(FILES, READY);
  const rows = () => tab().page.locator('.mod-pane .failure-rows');

  /** As when the token is revoked. The page is opened after that. */
  describe('of GitHub, by tf', () => {
    beforeEach(async () => {
      await tab().seed({
        'sync.json': {
          syncedAt: '2026-12-14T00:00:00Z',
          failing: {
            since: '2026-12-14T00:00:00Z',
            error: 'No access (403). See https://docs.github.com/rest.',
          },
        },
      });
      await rows().waitFor({ timeout: 20_000 });
      await tab().page.reload();
      await rows().waitFor({ timeout: 20_000 });
    }, 60_000);

    /** As in the terminal, GitHub's own words are under ERROR, and a page they name is one click away (#839, #2152). */
    test('The issues tf has stay, the row says so, and ERROR has the reason', async () => {
      const { page } = tab();
      expect(await rowNumbers(page)).toEqual([6, 5]);
      expect(
        await page.locator('header.status-bar .status-row').textContent(),
      ).toMatch(/⚠ can't read GitHub since \d\d:\d\d/);
      expect(await rows().locator('.detail').textContent()).toBe(
        'No access (403). See https://docs.github.com/rest.',
      );
      const link = rows().getByRole('link');
      expect(await link.getAttribute('href')).toBe(
        'https://docs.github.com/rest',
      );
      expect(await link.getAttribute('target')).toBe('_blank');
    });
  });

  /** tf's loop stops under an open tab, as when it crashes. */
  describe("of tf's loop, by the page", () => {
    beforeEach(async () => {
      tab().loop.stop();
      await rows().getByText("tf isn't running").waitFor({ timeout: 20_000 });
    }, 60_000);

    /** The issues tf last read are still worth having, so they stay (#2152). */
    test("ERROR says tf isn't running, over the issues last read", async () => {
      expect(await rows().locator('.heading').textContent()).toBe('ERROR');
      expect(await rows().locator('.detail').textContent()).toBe(
        "tf isn't running",
      );
      expect(await rowNumbers(tab().page)).toEqual([6, 5]);
    });
  });
});
