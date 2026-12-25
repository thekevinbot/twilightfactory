/**
 * The review site's copy of tf's mod pane marks a row whose agent works as the mod does: a robot and a spinning dot
 * (#2123), from the session's live agents (#2144). The site's /api is stubbed at the browser, so each spec reads exactly
 * the snapshots it gives.
 */
import { beforeAll, describe, expect, test } from 'vitest';
import { openPage } from '../../../utils/browser.ts';
import { given } from '../../../utils/given.ts';
import { serveWebPane } from '../../../utils/web-pane.ts';
import { SOON_MS, timeLeft } from '../../../utils/until.ts';

/**
 * The review site draws tf's mod pane in its right column (#2103), part of the epic that makes the site a browser copy
 * of Claude Code with the pane. The status row and the issue list read tf's snapshot and show what the terminal pane
 * shows: the same columns, labels, order, colours and epic expansion. The pane sits beside the chat, not inside it,
 * and the chat keeps its own width (#2122). It reads the loop's /pane, the mod's own snapshot in one read, and shows an
 * agent at work and a row that just closed as the mod does (#2123), from the session's live agents the loop serves
 * with it (#2144). The status row sits across the top of the page, above the chat and the pane (#2181). The pane
 * opens on its `mod` tab, at `/mod/` (#2182).
 */
describe('The review site pane with agents at work', () => {
  beforeAll(async () => {
    ({ url } = await serveWebPane());
  }, 60_000);

  let url: string;

  // A snapshot as tf's loop answers /state: main being fixed, a release due, and issues in every shape the list draws.
  const SNAPSHOT = {
    builtAt: new Date().toISOString(),
    main: { state: 'STOP', fixing: [7], label: 'fixing #7', tone: 'orange' },
    release: { due: true },
    issues: [
      { number: 5, title: 'Agent at it', state: 'open', status: 'WORKING' },
      { number: 6, title: 'Nobody yet', state: 'open', status: 'UNCLAIMED' },
      {
        number: 8,
        title: 'Tests failed',
        state: 'open',
        status: 'TESTS_FAILED',
        pullRequests: [13],
        note: 'tf: tests failed',
      },
      {
        number: 9,
        title: 'An epic',
        state: 'open',
        status: 'WORKING',
        progress: { done: 1, total: 3 },
        subIssues: [
          {
            number: 10,
            title: 'In review',
            state: 'open',
            status: 'PR',
            pullRequests: [12],
          },
          {
            number: 11,
            title: 'Done already',
            state: 'closed',
            status: 'MERGED',
          },
          {
            number: 14,
            title: 'Stuck one',
            state: 'open',
            status: 'STUCK',
            pullRequests: [15],
          },
        ],
      },
    ],
  };

  // The session's live agents the loop serves beside the state: #5's issue agent, in its worktree.
  const LIVE = [{ description: 'issue #5', cwd: '/repo/.worktrees/issue-5' }];

  // The mod tab once it has drawn its rows. The loop is stubbed at the browser, so the page reads exactly this snapshot.
  const openSite = async (state: object, live: object[]) => {
    const { page } = await openPage(new URL('mod/', url).href, opening =>
      opening.route('**/api/pane*', route =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ state, settings: {}, agents: [], live }),
        }),
      ),
    );
    await page.locator('.issue-row[data-number="5"]').waitFor();
    page.setDefaultTimeout(SOON_MS);
    return page;
  };

  const SPIN = ['◐', '◓', '◑', '◒'];

  /** #5's agent runs in the session, and nobody has started #6. */
  describe('with an agent on an issue', () => {
    const opened = given(() => openSite(SNAPSHOT, LIVE));

    /**
     * A row whose agent is at work shows the robot and a dot that spins in the suggestion colour, as the mod's row does
     * for a live agent (#2123). The loop marks that row as working only while its agent's process lives.
     */
    test('The review site shows an agent at work on its row with the robot and a spinning dot', async () => {
      const page = opened();
      const row = page.locator('.mod-pane .issue-row[data-number="5"]');
      expect(await row.locator('.emoji').textContent()).toBe('🤖');
      const dot = row.locator('.dot');
      expect(await dot.getAttribute('class')).toContain('tone-suggestion');
      const first = (await dot.textContent()) ?? '';
      expect(SPIN).toContain(first);
      await expect
        .poll(() => dot.textContent(), { timeout: timeLeft() })
        .not.toBe(first);
      expect(SPIN).toContain(await dot.textContent());
      expect(
        await page
          .locator('.mod-pane .issue-row[data-number="6"] .dot')
          .textContent(),
      ).toBe('◯');
    });
  });

  /** tf marks #5 working, but the session's agents are on #8's pull request and on #16, where tf asks Kevin. */
  describe('with agents on other rows than tf marks', () => {
    const opened = given(() =>
      openSite(
        {
          ...SNAPSHOT,
          issues: [
            ...SNAPSHOT.issues,
            {
              number: 16,
              title: 'Asks Kevin',
              state: 'open',
              status: 'NEEDS_KEVIN',
            },
          ],
        },
        [
          { description: 'pr issue-8', cwd: '/repo/.worktrees/issue-8' },
          { description: 'issue #16', cwd: '/repo/.worktrees/issue-16' },
        ],
      ),
    );

    /**
     * The rows follow the session's live agents, not the loop's working mark, as the mod's rows do (#2144). A row tf marks
     * working with no live agent of the session shows tf's yellow dot and a still dot. A pull request's agent in an issue's
     * worktree spins that row's dot and keeps its emoji, and an issue agent shows the robot even where tf asks Kevin.
     */
    test('The review site marks each row from the live agents, as the mod does', async () => {
      const row = (number: number) =>
        opened().locator(`.mod-pane .issue-row[data-number="${number}"]`);
      expect(await row(5).locator('.emoji').textContent()).toBe('🟡');
      expect(await row(5).locator('.dot').textContent()).toBe('●');
      expect(await row(5).locator('.dot').getAttribute('data-spin')).toBeNull();
      expect(await row(8).locator('.emoji').textContent()).toBe('❌');
      expect(SPIN).toContain(await row(8).locator('.dot').textContent());
      expect(await row(8).locator('.dot').getAttribute('class')).toContain(
        'tone-suggestion',
      );
      expect(await row(16).locator('.emoji').textContent()).toBe('🤖');
      expect(SPIN).toContain(await row(16).locator('.dot').textContent());
    });
  });
});
