/** The review site's board sorts every issue that isn't an epic into columns, iceboxed ones included (#2689, #2877). */
import type { Page } from 'playwright-core';
import { beforeAll, describe, expect, test } from 'vitest';
import { openPage, ready } from '../../../utils/browser.ts';
import { openIssue, repo } from '../../../utils/claude.ts';
import { idleGitHub } from '../../../utils/github.ts';
import { runLoop } from '../../../utils/loop.ts';
import { checkout } from '../../../utils/repo.ts';
import { mainRun, seedStore } from '../../../utils/store.ts';
import { openPull } from '../../../utils/train.ts';
import { serveWebPane } from '../../../utils/web-pane.ts';

/**
 * #9 waits, #7 has a pull request and #2 is iceboxed. Epic #5 has #4 waiting, #3 iceboxed and #10 closed under it.
 * tf's loop reads them from the sync's store.
 */
describe('The issue board', () => {
  let page: Page;
  beforeAll(async () => {
    const { cwd, sha } = await checkout(repo);
    const github = await idleGitHub(repo, sha);
    await seedStore(cwd, {
      'main.json': { branch: 'main', sha },
      'runs/1.json': mainRun(1, sha),
      [`statuses/${sha}.json`]: { sha, statuses: [] },
      ...openIssue(10, 'Sub done', {
        parent: 5,
        state: 'closed',
        stateReason: 'completed',
        closedAt: '2026-12-14T00:00:00Z',
      }),
      ...openIssue(9, 'Not started'),
      ...openIssue(7, 'In review'),
      ...openIssue(5, 'An epic'),
      ...openIssue(4, 'Sub waiting', { parent: 5 }),
      ...openIssue(3, 'Sub iced', { parent: 5, labels: ['icebox'] }),
      ...openIssue(2, 'Parked', { labels: ['icebox'] }),
      'pull-requests/70.json': openPull(repo, 70, 'issue-7', 'a'.repeat(40), {
        fixes: [7],
      }),
    });
    const loop = await runLoop(cwd, github.env);
    const site = await serveWebPane({ cwd, env: loop.env });
    ({ page } = await openPage(new URL('mod/', site.url).href));
    await ready(page, page.locator('.issue-row[data-number="9"]'));
    return async () => {
      site.stop();
      loop.stop();
      await github.stop();
    };
  }, 60_000);

  /** An iced sub-issue sits in Icebox though its epic is not iced. The epic itself and closed issues get no card. */
  test('Each open issue is a card in the column for how far along it is, and an epic is none', async () => {
    await page.locator('button[data-layout="board"]').click();
    const cards = (column: string) =>
      page
        .locator(`.board-column[data-column="${column}"] .board-card`)
        .evaluateAll(all => all.map(card => card.getAttribute('data-card')));
    await page.locator('.board-card[data-card="9"]').waitFor();
    expect({
      icebox: await cards('icebox'),
      queued: await cards('queued'),
      working: await cards('working'),
      review: await cards('review'),
      train: await cards('train'),
    }).toEqual({
      icebox: ['3', '2'],
      queued: ['9', '4'],
      working: [],
      review: ['7'],
      train: [],
    });
  });
});
