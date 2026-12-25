/**
 * A failed train splits in two until one pull request is left. Kevin, #2941: "Trains should nest visually. So if a train
 * spawns sub trains, they should be contained in the broader train. And clicking on that train somehow should show the
 * whole lineage." tf makes the splits here itself, from a failed run in the sync's copy (#3396).
 */
import { beforeAll, describe, expect, test } from 'vitest';
import {
  feeder,
  openPull,
  trainRun,
  trainStore,
} from '../../../utils/train.ts';
import { pushCommit, pushTrain } from '../../../utils/train-git.ts';
import { trainsTab } from '../../../utils/trains-tab.ts';
import { timeLeft } from '../../../utils/until.ts';

const repo = 'acme/widgets';

const queued = (minutes: number) => ({
  status: 'queued',
  conclusion: null,
  createdAt: new Date(Date.now() - minutes * 60_000).toISOString(),
});

/**
 * Train #40 with #12 and #15 failed run 900, and tf split it. The half with #12 failed too; the half with #15 waits for
 * a runner. #40 meanwhile tests a new batch, #16, whose run waits as well.
 */
describe('A failed train and its halves', () => {
  const tab = trainsTab(
    repo,
    [12, 15, 16],
    checkout => {
      const { cwd, heads, main } = checkout;
      const riders = new Map(
        [12, 15].map(number => [number, heads.get(number) ?? '']),
      );
      const sha = pushTrain(cwd, main, riders);
      return {
        ...trainStore(checkout, [
          feeder(checkout, 12),
          feeder(checkout, 15),
          { number: 40, head: 'train', sha },
        ]),
        'runs/900.json': trainRun(repo, 900, 'train', sha, {
          conclusion: 'failure',
          pullRequests: [40],
        }),
      };
    },
    'section.lane[data-branch="split-40-b"]',
  );
  beforeAll(async () => {
    const { checkout, page, seed } = tab();
    const { branch, cwd, heads, main } = checkout;
    const next = pushTrain(cwd, main, new Map([[16, heads.get(16) ?? '']]));
    await seed({
      'runs/901.json': trainRun(repo, 901, 'split-40-a', branch('split-40-a'), {
        conclusion: 'failure',
      }),
      'runs/902.json': trainRun(
        repo,
        902,
        'split-40-b',
        branch('split-40-b'),
        queued(10),
      ),
      'runs/903.json': trainRun(repo, 903, 'train', next, queued(5)),
      'pull-requests/16.json': openPull(
        repo,
        16,
        'issue-16',
        heads.get(16) ?? '',
      ),
      'pull-requests/40.json': openPull(repo, 40, 'train', next),
    });
    await page
      .locator('section.lane[data-branch="train"] .place-in-line')
      .waitFor({ timeout: 20_000 });
    // The card comes once #40's new head is in the store too, whichever file the page read first.
    await page
      .locator(
        'section.family[data-pull="40"] section.lane[data-branch="split-40-a"] li.cell.culprit',
      )
      .waitFor({ timeout: 20_000 });
    await page.waitForFunction(() => !document.querySelector('.flight'));
  }, 60_000);

  const branches = (within: string) =>
    tab()
      .page.locator(`${within} section.lane`)
      .evaluateAll(lanes => lanes.map(lane => lane.dataset.branch));

  /** One pull request carries batch after batch, so the halves belong to the failed batch and not to whatever #40 tests now (#3509). */
  test('the halves sit in the failed train, apart from its next batch', async () => {
    const halves = await branches('.trains > section.family[data-pull="40"]');
    expect(halves.toSorted()).toEqual(['split-40-a', 'split-40-b']);
    expect(
      await branches('.trains > section.lane[data-branch="train"]'),
    ).toEqual([]);
    expect(await tab().page.locator('.trains > section.lane').count()).toBe(1);
  });

  /** A click on it shows each build under the one it came from, how it ended, and which pull request broke it (#2941). */
  test('a click on the failed train shows its whole lineage', async () => {
    const family = tab().page.locator('section.family[data-pull="40"]');
    await family
      .locator(':scope > details > summary')
      .click({ timeout: timeLeft() });
    const builds = await family
      .locator(':scope > details[open] ol.tree li')
      .evaluateAll(items =>
        items.map(item =>
          Array.from(
            item.querySelectorAll(
              ':scope > .branch, :scope > .result, :scope > .culprit',
            ),
            part => part.textContent,
          ).concat(
            item.parentElement?.closest('li')?.dataset.pull ?? 'the first',
          ),
        ),
      );
    // The halves are listed in the order tf happened to push them.
    expect(builds.toSorted()).toEqual([
      ['split-40-a', 'failed', 'culprit #12', '40'],
      ['split-40-b', 'testing', '40'],
      ['train', 'failed', 'the first'],
    ]);
  });

  /** Nobody can say how long a runner takes to come free, so a waiting train shows its place in line, the longest wait first (#3256). */
  test('a train waiting for a runner shows its place in line', async () => {
    const places = await tab()
      .page.locator('section.lane')
      .evaluateAll(lanes =>
        lanes.map(lane => {
          const place = lane.querySelector(':scope > header .place-in-line');
          return [
            lane.dataset.branch,
            place?.textContent,
            place?.getAttribute('aria-label'),
            lane.querySelector(':scope > header .state')?.textContent,
          ];
        }),
      );
    expect(places.toSorted()).toEqual([
      ['split-40-a', undefined, undefined, 'failed'],
      [
        'split-40-b',
        '1',
        '1st of 2 trains waiting for a runner',
        expect.stringContaining('waiting for a runner'),
      ],
      [
        'train',
        '2',
        '2nd of 2 trains waiting for a runner',
        expect.stringContaining('waiting for a runner'),
      ],
    ]);
  });

  /** Once the one that broke it has a fix, its half holds nothing. It leaves the tab, with no empty "failed" card (#2867). */
  test('a half whose pull request got a fix goes, and the pull request waits apart', async () => {
    const { checkout, page, seed } = tab();
    const fixed = pushCommit(
      checkout.cwd,
      checkout.heads.get(12) ?? '',
      'refs/heads/issue-12',
      'fix.txt',
    );
    await seed({
      'pull-requests/12.json': openPull(repo, 12, 'issue-12', fixed, {
        mergeable: 'mergeable',
      }),
    });
    // The circle slides there for most of a second, hidden until it lands.
    await page
      .locator('section.apart li.cell[data-pull="12"]')
      .waitFor({ state: 'attached', timeout: timeLeft() });
    expect(await branches('.trains')).not.toContain('split-40-a');
  });
});
