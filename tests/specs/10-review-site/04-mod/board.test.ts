/**
 * The mod tab shows its issues as a table or as a board (#2689). The board took the graph's place (#2880): each open
 * issue is a card in the column for how far along it is, and a card dragged to another column changes its issue on
 * GitHub (#2879). `08-pane/02-board` checks how the board sorts issues with no agent and no train.
 */
import type { Page } from 'playwright-core';
import { beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { moving, openPage } from '../../../utils/browser.ts';
import { openIssue, repo } from '../../../utils/claude.ts';
import { modTab } from '../../../utils/mod-tab.ts';
import {
  feeder,
  openPull,
  startTrain,
  trainRun,
  trainStore,
} from '../../../utils/train.ts';
import { pushTrain, trainCheckout } from '../../../utils/train-git.ts';
import { serveWebPane } from '../../../utils/web-pane.ts';
import { whenDone } from '../../../utils/when-done.ts';
import { timeLeft } from '../../../utils/until.ts';

const column = (page: Page, name: string) =>
  page.locator(`.board-column[data-column="${name}"]`);
const card = (page: Page, number: number) =>
  page.locator(`.board-card[data-card="${number}"]`);
const inColumn = (page: Page, name: string, number: number) =>
  column(page, name).locator(`.board-card[data-card="${number}"]`);
const toast = (page: Page, text: string) =>
  page.locator('.mod-pane .toast').getByText(text, { exact: true }).waitFor();

// #1, #2 and #3 are iced. #8 has its agent at work, as does #4 under epic #5. #7 has a pull request, and #9, #10 and
// #12 wait.
const FILES = {
  ...openIssue(1, 'Iced one', { labels: ['icebox'] }),
  ...openIssue(2, 'Iced two', { labels: ['icebox'] }),
  ...openIssue(4, 'Part at work', { parent: 5, labels: ['claim'] }),
  ...openIssue(5, 'An epic'),
  ...openIssue(7, 'In review'),
  'pull-requests/70.json': openPull(repo, 70, 'issue-7', 'a'.repeat(40), {
    fixes: [7],
  }),
  ...openIssue(8, 'Agent at it', { labels: ['claim'] }),
  ...openIssue(9, 'Waits'),
  ...openIssue(10, 'Moves on'),
  ...openIssue(12, 'Cannot move'),
};

/** One loop for every test here, and a fresh page on the board for each. */
describe('The board in the mod tab', () => {
  const tab = modTab(
    FILES,
    '.mod-pane .issue-row[data-number="8"] .emoji:text("🤖")',
  );
  beforeEach(async () => {
    const { page } = tab();
    await page.getByRole('button', { name: 'board', exact: true }).click();
    await inColumn(page, 'working', 4).waitFor();
  }, 60_000);

  // The labels put on and taken off this issue on GitHub.
  const labels = async (number: number) =>
    (await tab().github.requests())
      .filter(({ absoluteUrl }) =>
        absoluteUrl.includes(`/issues/${number}/labels`),
      )
      .map(({ method, absoluteUrl, body }) =>
        method === 'POST'
          ? `+ ${JSON.parse(body).labels}`
          : `- ${absoluteUrl.split('/').at(-1)}`,
      );

  /** Left to right is an issue's way through tf. The graph is gone (#2880). */
  test('Its toggle stands beside the table, and its columns run in the order an issue moves', async () => {
    const { page } = tab();
    const toggles = page.locator('.mod-pane .pane-layouts button');
    expect(
      await toggles.evaluateAll(all =>
        all.map(each => [each.textContent, each.getAttribute('aria-pressed')]),
      ),
    ).toEqual([
      ['table', 'false'],
      ['board', 'true'],
    ]);
    const headings = page.locator('.board-column > h3');
    expect(await headings.allTextContents()).toEqual([
      'Icebox',
      'Queued',
      'Agent working',
      'Pull request open',
      'Riding a train',
    ]);
    const lefts = await headings.evaluateAll(all =>
      all.map(each => each.getBoundingClientRect().x),
    );
    expect(lefts).toEqual(lefts.toSorted((a, b) => a - b));
  });

  /** Only the first three columns hold what a drag can change; past them the pull request decides (#2879). */
  test('Cards drag until their issue has a pull request', async () => {
    const { page } = tab();
    const drags = (number: number) =>
      card(page, number).getAttribute('draggable');
    expect({
      iced: await drags(1),
      queued: await drags(9),
      working: await drags(8),
      review: await drags(7),
    }).toEqual({ iced: 'true', queued: 'true', working: 'true', review: null });
  });

  /** A drop writes the label the column stands for, and a toast says it was written (#2879). */
  test('A drop into Icebox ices the issue, and one out of it thaws it', async () => {
    const { page } = tab();
    await card(page, 9).dragTo(column(page, 'icebox'));
    await toast(page, 'tf: iced #9');
    await card(page, 2).dragTo(column(page, 'queued'));
    await toast(page, 'tf: thawed #2');
    expect([await labels(9), await labels(2)]).toEqual([
      ['+ icebox'],
      ['- icebox'],
    ]);
  });

  /** tf starts no agent on an iced issue, so it is thawed before it is claimed (#2879). */
  test('An iced card dropped on Agent working is thawed, then claimed', async () => {
    const { page } = tab();
    await card(page, 1).dragTo(column(page, 'working'));
    await toast(page, 'tf: claimed #1');
    expect(await labels(1)).toEqual(['- icebox', '+ claim']);
  });

  /** Kevin may change his mind halfway through a drag. The second drop shows the first one had its time. */
  test('A card dropped in its own column changes nothing', async () => {
    const { page, github } = tab();
    await github.refuseLabels(12);
    await card(page, 8).dragTo(column(page, 'working'));
    await card(page, 12).dragTo(column(page, 'icebox'));
    await toast(page, "tf: couldn't move #12");
    expect(await labels(8)).toEqual([]);
  });

  /** A card that jumped would look gone, so it moves where the eye can follow it (#2878). */
  test('A card whose issue gets an agent slides from Queued to Agent working', async () => {
    const { page, seed } = tab();
    await moving(page);
    await inColumn(page, 'queued', 10).waitFor();
    await seed(openIssue(10, 'Moves on', { labels: ['claim'] }));
    const slide = await page.waitForFunction(() => {
      const moved = document.querySelector(
        '.board-column[data-column="working"] .board-card[data-card="10"]',
      );
      const [first] = moved?.getAnimations() ?? [];
      return first?.effect instanceof KeyframeEffect
        ? first.effect.getKeyframes().map(({ transform }) => String(transform))
        : undefined;
    });
    expect(await slide.jsonValue()).toEqual([
      expect.stringMatching(/^translate\(-\d/),
      'none',
    ]);
  });
});

/** #6's pull request #60 is on a train whose tests run. */
describe('The board while a train runs', () => {
  let page: Page;
  beforeAll(async () => {
    const checkout = await trainCheckout(repo, [60]);
    const { cwd, main, heads } = checkout;
    const train = pushTrain(cwd, main, heads);
    const { env } = await startTrain(checkout, {
      ...trainStore(checkout, [
        feeder(checkout, 60),
        { number: 40, head: 'train', sha: train },
      ]),
      'runs/9.json': trainRun(repo, 9, 'train', train, {
        status: 'in_progress',
        conclusion: null,
      }),
      ...openIssue(6, 'On the train'),
      'pull-requests/60.json': openPull(
        repo,
        60,
        'issue-6',
        heads.get(60) ?? '',
        { fixes: [6] },
      ),
    });
    const site = await serveWebPane({ cwd, env });
    whenDone(site.stop);
    ({ page } = await openPage(new URL('mod/', site.url).href));
    await page
      .locator('.mod-pane .issue-row[data-number="6"]')
      .waitFor({ timeout: 20_000 });
  }, 60_000);

  /** Once a train has it, the pull request is on its way to main, so it leaves the column for open ones (#2689). */
  test('An issue whose pull request rides the train sits in the last column, and does not drag', async () => {
    await page.getByRole('button', { name: 'board', exact: true }).click();
    await inColumn(page, 'train', 6).waitFor({ timeout: timeLeft() });
    expect(await card(page, 6).count()).toBe(1);
    expect(await card(page, 6).getAttribute('draggable')).toBeNull();
  });
});
