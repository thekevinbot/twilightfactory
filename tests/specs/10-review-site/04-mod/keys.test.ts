/**
 * The mod tab takes the terminal pane's keys, so Kevin works the list from the browser as he does beside Claude Code
 * (#2104). The commands under the list do the same with a click.
 */
import type { Page } from 'playwright-core';
import { beforeEach, describe, expect, test } from 'vitest';
import { chatOf } from '../../../utils/chat-site.ts';
import { openIssue, repo } from '../../../utils/claude.ts';
import { modTab, ringed, rowNumbers, rowOf } from '../../../utils/mod-tab.ts';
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

const prompt = (page: Page) => chatOf(page).getByRole('textbox');

const commands = (page: Page) =>
  page.locator('.mod-pane .command-bar button').allTextContents();

const toast = (page: Page, text: string) =>
  page.locator('.mod-pane .toast').getByText(text, { exact: true }).waitFor();

const press = async (page: Page, ...keys: string[]) => {
  for (const key of keys) {
    await page.keyboard.press(key);
  }
};

/** Epic #9 has #10 in review, tf asks Kevin about #8, which has a pull request, and nobody has started #6 or #5. */
describe('The mod tab from the keyboard', () => {
  const tab = modTab(
    {
      ...openIssue(5, 'Nobody either'),
      ...openIssue(6, 'Nobody yet'),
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
    },
    '.mod-pane .issue-row[data-number="8"] .emoji:text("🙋")',
  );

  beforeEach(() => prompt(tab().page).focus());

  /** The chat has the keys until Kevin asks for the pane's, and Up in a draft moves its cursor (#2104). */
  test('Up from an empty prompt rings the newest issue, and from a draft does not', async () => {
    const { page } = tab();
    await page.keyboard.type('hello');
    await press(page, 'ArrowUp');
    expect(await ringed(page)).toEqual([]);
    await prompt(page).fill('');
    await press(page, 'ArrowUp');
    expect(await ringed(page)).toEqual(['#9']);
  });

  /** Down and up move row by row to the status row, and stop at either end (#2104). */
  test('The arrows move the ring, and Escape gives the keys back to the prompt', async () => {
    const { page } = tab();
    await press(page, 'ArrowUp', 'ArrowDown', 'ArrowDown');
    expect(await ringed(page)).toEqual(['#6']);
    await press(page, 'ArrowDown', 'ArrowDown');
    expect(await ringed(page)).toEqual(['#5']);
    await press(page, 'ArrowUp', 'ArrowUp', 'ArrowUp', 'ArrowUp', 'ArrowUp');
    expect(await ringed(page)).toEqual(['status']);
    await press(page, 'Escape');
    expect(await ringed(page)).toEqual([]);
    await page.keyboard.type('back');
    expect(await prompt(page).inputValue()).toBe('back');
  });

  /** A row with a pull request has a second stop, so Kevin reaches GitHub without the mouse (#2104). */
  test("Right goes to a row's pull request, and Enter opens it on GitHub", async () => {
    const { page } = tab();
    await page
      .context()
      .route('https://github.com/**', route =>
        route.fulfill({ contentType: 'text/html', body: '<p>github</p>' }),
      );
    await press(page, 'ArrowUp', 'ArrowDown', 'ArrowRight');
    expect(await ringed(page)).toEqual(['#8:pr']);
    const popup = page.waitForEvent('popup');
    await press(page, 'Enter');
    expect((await popup).url()).toBe(`https://github.com/${repo}/pull/13`);
    await press(page, 'ArrowLeft');
    expect(await ringed(page)).toEqual(['#8']);
  });

  /** Shut from a sub-issue's row, the epic hides that row, so the ring goes up to the epic (#2104). */
  test('e opens the ringed epic, and shuts it from a row under it', async () => {
    const { page } = tab();
    await press(page, 'ArrowUp', 'e');
    expect(await rowNumbers(page)).toEqual([9, 10, 8, 6, 5]);
    await press(page, 'ArrowDown');
    expect(await ringed(page)).toEqual(['#10']);
    await press(page, 'e');
    expect(await rowNumbers(page)).toEqual([9, 8, 6, 5]);
    expect(await ringed(page)).toEqual(['#9']);
  });

  /** The terminal's status row opens its run menu from the keyboard, and so does this one (#2109). */
  test('Enter on the status row opens the run menu, and Escape shuts it with the row still ringed', async () => {
    const { page } = tab();
    await press(page, 'ArrowUp', 'ArrowUp', 'Enter');
    const run = page.getByRole('button', { name: 'trigger plain run' });
    await run.waitFor();
    await press(page, 'Escape');
    await run.waitFor({ state: 'hidden' });
    expect(await ringed(page)).toEqual(['status']);
  });

  /** Tab walks a page's rows as in any browser, and Enter is how a link opens there (#2104). */
  test('Enter on a row reached by Tab opens it, and Escape closes it', async () => {
    const { page } = tab();
    await rowOf(page, 6).focus();
    await press(page, 'Enter');
    const heading = page.locator('.mod-pane .issue-view h2');
    await heading.getByText('#6 Nobody yet').waitFor();
    await press(page, 'Escape');
    await rowOf(page, 6).waitFor();
  });

  /** Kevin sees what he can do to the row he is on, and only that (#2104). */
  test("The command bar lists the ringed row's commands", async () => {
    const { page } = tab();
    expect(await commands(page)).toEqual([]);
    await press(page, 'ArrowUp');
    expect(await commands(page)).toEqual(['x close', 'e expand']);
    await press(page, 'ArrowDown');
    expect(await commands(page)).toEqual(['x close', 'd discuss']);
    await press(page, 'ArrowDown');
    expect(await commands(page)).toEqual(['a start an agent', 'x close']);
  });

  /** An issue closed with its pull request left open would still land, so both close, the pull request first (#2104). */
  test('x closes the issue and its pull request on GitHub, and says so', async () => {
    const { page, github } = tab();
    await press(page, 'ArrowUp', 'ArrowDown', 'x');
    await toast(page, 'tf: closed #8 and PR #13');
    const closed = (await github.requests()).filter(
      ({ method }) => method === 'PATCH',
    );
    expect(
      closed.map(({ absoluteUrl, body }) => [
        new URL(absoluteUrl).pathname,
        JSON.parse(body).state,
      ]),
    ).toEqual([
      [`/repos/${repo}/pulls/13`, 'closed'],
      [`/repos/${repo}/issues/8`, 'closed'],
    ]);
  });

  /** `claim` on GitHub is what starts an agent, so that is what the key and the button both add (#2104). */
  test.for([
    ['a', 6, (page: Page) => press(page, 'ArrowDown', 'ArrowDown', 'a')],
    [
      'The start an agent button',
      5,
      async (page: Page) => {
        await press(page, 'ArrowDown', 'ArrowDown', 'ArrowDown');
        await page
          .locator('.mod-pane .command-bar')
          .getByRole('button', { name: 'start an agent' })
          .click();
      },
    ],
  ] as const)('%s claims #%i on GitHub', async ([, number, act]) => {
    const { page, github } = tab();
    await press(page, 'ArrowUp');
    await act(page);
    await toast(page, `tf: claimed #${number}`);
    const labelled = (await github.requests()).filter(
      ({ method, absoluteUrl }) =>
        method === 'POST' && absoluteUrl.endsWith(`/issues/${number}/labels`),
    );
    expect(labelled.map(({ body }) => JSON.parse(body))).toEqual([
      { labels: ['claim'] },
    ]);
  });

  /** Kevin answers tf's question in the chat, so Claude gets the question and where to read about it (#2104). */
  test('d asks Claude about the question tf put on the issue', async () => {
    const { page, session } = tab();
    await press(page, 'ArrowUp', 'ArrowDown', 'd');
    await expect.poll(() => session.sent(), { interval: 10 }).toHaveLength(1);
    expect(session.sent()[0]).toContain(
      `Kevin pressed d to discuss the question tf is asking him on #8 "Asks Kevin": https://github.com/${repo}/issues/8`,
    );
    expect(session.sent()[0]).toContain(`https://github.com/${repo}/pull/13`);
  });

  /** An epic matches by its sub-issues too, since they are hidden under it (#2109). */
  test('/ narrows the list as Kevin types, and Enter rings the first row left', async () => {
    const { page, github } = tab();
    const before = await github.writes();
    await press(page, 'ArrowUp', '/');
    await page.keyboard.type('review');
    expect(await rowNumbers(page)).toEqual([9]);
    await page.locator('.mod-pane .pane-search input').fill('');
    // Its letters are row keys, which the field keeps from the list.
    await page.keyboard.type('nobody yet');
    expect(await rowNumbers(page)).toEqual([6]);
    await press(page, 'Enter');
    expect(await ringed(page)).toEqual(['#6']);
    await press(page, '/', 'Escape');
    await page
      .locator('.mod-pane .pane-search input')
      .waitFor({ state: 'hidden' });
    expect(await rowNumbers(page)).toEqual([9, 8, 6, 5]);
    expect(await github.writes()).toEqual(before);
  });

  /** The rows he searched for stay until he is done with them: one Escape brings back the list, the next the prompt (#2109). */
  test('Escape on a searched list shows every issue again', async () => {
    const { page } = tab();
    await press(page, 'ArrowUp', '/');
    await page.keyboard.type('nobody yet');
    await press(page, 'Enter', 'Escape');
    expect(await rowNumbers(page)).toEqual([9, 8, 6, 5]);
    expect(await ringed(page)).toEqual(['#9']);
    await press(page, 'Escape');
    expect(await ringed(page)).toEqual([]);
  });

  /** A click beside the pane takes the keys away from it, and the open issue is still what Escape is for (#2119). */
  test('Escape closes an open issue after a click in the chat, but not while he types there', async () => {
    const { page } = tab();
    const view = page.locator('.mod-pane .issue-view h2');
    await press(page, 'ArrowUp', 'Enter');
    await view.getByText('#9 An epic').waitFor();
    await prompt(page).click();
    await press(page, 'Escape');
    expect(await view.isVisible()).toBe(true);
    await chatOf(page).getByText('Watch the trains.').click();
    await press(page, 'Escape');
    await view.waitFor({ state: 'detached' });
  });

  /** Enter opens the ringed issue in place of the list, and Escape comes back to the same row (#2119). */
  test('Enter opens the ringed issue, and Escape returns to its row', async () => {
    const { page } = tab();
    await press(page, 'ArrowUp', 'ArrowDown', 'ArrowDown', 'Enter');
    await page
      .locator('.mod-pane .issue-view h2')
      .getByText('#6 Nobody yet')
      .waitFor();
    expect(await rowNumbers(page)).toEqual([]);
    await press(page, 'Escape');
    await rowOf(page, 6).waitFor();
    expect(await ringed(page)).toEqual(['#6']);
  });
});
