/**
 * A command in the mod tab that GitHub refuses. tf does it on GitHub, where a write can fail for reasons of its own, so
 * the page has to say that nothing was done (#2104).
 */
import { beforeEach, describe, expect, test } from 'vitest';
import { chatOf } from '../../../utils/chat-site.ts';
import { openIssue, repo } from '../../../utils/claude.ts';
import { modTab } from '../../../utils/mod-tab.ts';
import { openPull } from '../../../utils/train.ts';

/** #6 can't be labeled, and #13, the pull request that closes #8, can't be closed. The ring is on #8, the newest. */
describe('A command GitHub refuses', () => {
  const tab = modTab(
    {
      ...openIssue(6, 'Nobody yet'),
      ...openIssue(8, 'In review'),
      'pull-requests/13.json': openPull(repo, 13, 'issue-8', 'a'.repeat(40), {
        fixes: [8],
      }),
    },
    '.mod-pane .issue-row[data-number="8"]',
  );
  beforeEach(async () => {
    const { github, page } = tab();
    await github.refuseLabels(6);
    await github.refuseClose(13);
    await chatOf(page).getByRole('textbox').focus();
    await page.keyboard.press('ArrowUp');
  });

  const toast = (text: string) =>
    tab()
      .page.locator('.mod-pane .toast')
      .getByText(text, { exact: true })
      .waitFor();

  /** Kevin would otherwise wait for an agent that never comes (#2104). */
  test('a says it could not claim the issue', async () => {
    await tab().page.keyboard.press('ArrowDown');
    await tab().page.keyboard.press('a');
    await toast("tf: couldn't claim #6");
  });

  /** With its pull request still open the work would land, so the issue stays open too (#2104). */
  test('x says it could not close the issue, and leaves it open', async () => {
    const { page, github } = tab();
    await page.keyboard.press('x');
    await toast("tf: couldn't close #8");
    const changed = (await github.requests()).filter(
      ({ method }) => method === 'PATCH',
    );
    expect(
      changed.map(({ absoluteUrl }) => new URL(absoluteUrl).pathname),
    ).toEqual([`/repos/${repo}/pulls/13`]);
  });
});
