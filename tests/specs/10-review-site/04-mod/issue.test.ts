/**
 * An issue opens inside tf's pane, in place of the list, as the terminal's issue view takes over its pane (#2105,
 * #2119). It reads as the terminal's does, and offers to start an agent exactly when the terminal does (#2120).
 */
import type { Page } from 'playwright-core';
import { beforeEach, describe, expect, test } from 'vitest';
import { addressOf } from '../../../utils/browser.ts';
import { openIssue, repo } from '../../../utils/claude.ts';
import {
  modTab,
  openDrawn,
  ringed,
  rowNumbers,
  rowOf,
} from '../../../utils/mod-tab.ts';
import { openPull } from '../../../utils/train.ts';

const issueUrl = (number: number) =>
  `https://github.com/${repo}/issues/${number}`;

// #7 has its agent at work and #8 a pull request. Epic #9 has #10 open and #5 closed. Nobody has started #6, #11 or #12,
// and #6 links #9 from its body and its comment. No issue #404 exists.
const FILES = {
  ...openIssue(5, 'Done already', {
    parent: 9,
    state: 'closed',
    stateReason: 'completed',
    closedAt: '2026-12-14T00:00:00Z',
  }),
  ...openIssue(6, 'Nobody yet', {
    author: 'octocat',
    labels: ['mod', 'ui'],
    body: `Show it **like the mod**. Part of [the epic](${issueUrl(9)}), not [the lost one](${issueUrl(404)}).`,
    comments: [
      {
        id: 1,
        kind: 'comment',
        author: 'hubot',
        body: `See ${issueUrl(9)}`,
        url: `${issueUrl(6)}#issuecomment-1`,
        createdAt: '2026-12-08T10:00:00Z',
      },
    ],
  }),
  ...openIssue(7, 'Agent at it', { labels: ['claim'] }),
  ...openIssue(8, 'In review'),
  'pull-requests/13.json': openPull(repo, 13, 'issue-8', 'a'.repeat(40), {
    fixes: [8],
  }),
  ...openIssue(9, 'An epic'),
  ...openIssue(10, 'A part', { parent: 9 }),
  ...openIssue(11, 'Never starts', { body: 'Never.' }),
  ...openIssue(12, 'Starts'),
};

const view = (page: Page) => page.locator('.mod-pane .issue-view');
const start = (page: Page) => view(page).locator('[data-start]');

const opened = async (page: Page, number: number, title: string) => {
  await view(page)
    .getByRole('heading', { name: `#${number} ${title}`, exact: true })
    .waitFor();
};
const click = async (page: Page, number: number, title: string) => {
  await rowOf(page, number).locator('.title').click();
  await opened(page, number, title);
};

/** One loop for every test here, and a fresh page on the list for each. */
describe('An issue in the mod tab', () => {
  const tab = modTab(
    FILES,
    '.mod-pane .issue-row[data-number="7"] .emoji:text("🤖")',
  );

  /** A click used to only ring the row, which looked like nothing happened (#2647). Back returns to where Kevin was. */
  test('A click on its row opens it in place of the list, and back returns with the row ringed', async () => {
    const { page } = tab();
    await click(page, 6, 'Nobody yet');
    expect(await rowNumbers(page)).toEqual([]);
    await view(page).getByRole('button', { name: 'Esc back' }).click();
    await rowOf(page, 6).waitFor();
    expect(await ringed(page)).toEqual(['#6']);
    expect(await view(page).isVisible()).toBe(false);
  });

  /** Who wrote it, its labels, and its words as GitHub formats them (#2105). */
  test('It shows its author, labels, body and comments, with markdown drawn', async () => {
    const { page } = tab();
    await click(page, 6, 'Nobody yet');
    expect(await view(page).locator('.byline').allTextContents()).toEqual([
      'octocat · mod, ui',
      issueUrl(6),
    ]);
    expect(await view(page).locator('strong').textContent()).toBe(
      'like the mod',
    );
    expect(await view(page).locator('.comment h3').textContent()).toBe(
      'hubot 2026-12-08',
    );
    expect(
      await view(page).locator('.comment .markdown').textContent(),
    ).toContain('See ');
  });

  /** The link used to leave the page for GitHub, and the chat beside it was gone (#2151). */
  test.for([
    ['body', '.markdown a:text("the epic")'],
    ['comment', '.comment a'],
  ] as const)(
    'A link to another issue in its %s opens that issue in the pane',
    async ([, link]) => {
      const { page } = tab();
      const before = await addressOf(page);
      await click(page, 6, 'Nobody yet');
      await view(page).locator(link).click();
      await opened(page, 9, 'An epic');
      expect(await addressOf(page)).toEqual(before);
    },
  );

  /** The loop's own error could name a path or a token, so the page shows the terminal's label for it (#835, #2285). */
  test('An issue tf cannot read says tf crashed, and nothing else', async () => {
    const { page } = tab();
    await click(page, 6, 'Nobody yet');
    await view(page).getByRole('link', { name: 'the lost one' }).click();
    await view(page).getByText('tf crashed', { exact: true }).waitFor();
    expect(await view(page).textContent()).toBe('tf crashed');
  });

  /** An agent that starts is one press away, and tf starts it from the `claim` label on GitHub (#2105). */
  test('Start agent claims the issue and says so', async () => {
    const { page, github } = tab();
    await click(page, 12, 'Starts');
    expect(await start(page).textContent()).toBe('start agent');
    await start(page).click();
    await view(page).getByRole('button', { name: 'agent asked' }).waitFor();
    const labels = (await github.requests()).filter(({ absoluteUrl }) =>
      absoluteUrl.endsWith('/issues/12/labels'),
    );
    expect(
      labels.map(({ method, body }) => [method, JSON.parse(body)]),
    ).toEqual([['POST', { labels: ['claim'] }]]);
  });

  /**
   * An agent at work needs no second one (#1276), a pull request gets its own agent (#938), and an epic's agents work
   * its sub-issues (#1028).
   */
  test.for([
    { number: 7, title: 'Agent at it', why: 'has an agent at work' },
    { number: 8, title: 'In review', why: 'has a pull request' },
    { number: 9, title: 'An epic', why: 'is an epic' },
  ])('An issue that $why offers no agent', async ({ number, title }) => {
    const { page } = tab();
    await click(page, number, title);
    expect(await start(page).count()).toBe(0);
  });

  /** A sub-issue is listed under its epic, and is worked like any other while it is open (#2120). */
  test('An open sub-issue offers an agent', async () => {
    const { page } = tab();
    await rowOf(page, 9).locator('.disclosure').click();
    await click(page, 10, 'A part');
    expect(await start(page).textContent()).toBe('start agent');
  });

  /** #5 is done, so there is nothing for an agent to do (#2120). */
  test('A closed sub-issue offers none', async () => {
    const { page } = tab();
    await rowOf(page, 9).locator('.disclosure').click();
    await page.locator('.mod-pane .closed-toggle').click();
    await click(page, 5, 'Done already');
    expect(await start(page).count()).toBe(0);
  });

  /** #11 is open in the pane, and GitHub refuses its labels. */
  describe('that GitHub refuses to label', () => {
    beforeEach(async () => {
      const { page, github } = tab();
      await github.refuseLabels(11);
      await openDrawn(page, 11);
    }, 60_000);

    /** A poll used to wipe the reason before Kevin could read it (#2250). It is tf's label, not GitHub's words (#2278). */
    test('A refused start says so in fixed words, and stays through a poll', async () => {
      const { page, seed } = tab();
      await start(page).click();
      const refusal = view(page).locator('.start-failure');
      await refusal.waitFor();
      await seed(openIssue(11, 'Never starts', { labels: ['polled'] }));
      await view(page).getByText('thekevinbot · polled').waitFor();
      expect(await refusal.textContent()).toBe('tf: no agent on #11: crashed');
      expect(await page.locator('body').textContent()).not.toContain(
        'No labels today',
      );
    });
  });
});
