/**
 * Where each train came from, on the review site's trains tab. Kevin, #2720: "I should be able to click onto a train
 * and see its lineage." Nothing on GitHub ties a train to the one it came from once that branch is gone, so tf keeps a
 * record of each build. Read from the sync's copy of GitHub (#3396), against a bare origin on disk.
 */
import { beforeEach, describe, expect, test } from 'vitest';
import { openPage } from '../../../utils/browser.ts';
import {
  feeder,
  startTrain,
  trainRun,
  trainStore,
  warmTrain,
} from '../../../utils/train.ts';
import { pushTrain, trainCheckout } from '../../../utils/train-git.ts';
import { serveWebPane } from '../../../utils/web-pane.ts';
import { whenDone } from '../../../utils/when-done.ts';
import { timeLeft, until } from '../../../utils/until.ts';

const repo = 'acme/widgets';
const BUILD_MS = 20_000;

// Run 900 on #40's head failed after ten minutes.
const failedRun = (sha: string) =>
  trainRun(repo, 900, 'train', sha, {
    conclusion: 'failure',
    pullRequests: [40],
    updatedAt: '2026-12-14T00:10:00Z',
  });

const testing = (id: number, branch: string, sha: string, pull: number) =>
  trainRun(repo, id, branch, sha, {
    status: 'in_progress',
    conclusion: null,
    pullRequests: [pull],
  });

// The review site's trains tab open on `build`'s world before each test, once it draws `branch`. Returns that train's
// lineage: the line shown, and what a click on it opens.
const opened = (
  branch: string,
  build: () => Promise<{ cwd: string; env: Record<string, string> }>,
) => {
  let lineage: Awaited<ReturnType<typeof draw>> | undefined;
  const draw = async () => {
    const site = await serveWebPane(await build());
    whenDone(site.stop);
    await until(
      async () =>
        (await fetch(new URL('api/system', site.url)).catch(() => undefined))
          ?.ok === true,
      BUILD_MS,
    );
    const { page } = await openPage(site.url);
    await page
      .locator('nav.pages')
      .getByRole('link', { name: 'trains', exact: true })
      .click();
    const details = page.locator(
      `section.lane[data-branch="${branch}"] > details.lineage`,
    );
    await details.waitFor({ timeout: BUILD_MS });
    return details;
  };
  beforeEach(async () => {
    lineage = await draw();
  }, 60_000);
  return () => {
    if (!lineage) {
      throw new Error('the trains tab is not open');
    }
    return {
      line: lineage.locator('summary'),
      builds: lineage.locator('ol.chain > li'),
      leftOut: lineage.locator('ul.left-out > li'),
    };
  };
};

/** The halves of a failed train (#2720). */
describe('A train split from a failed one', () => {
  warmTrain(repo);
  const lineage = opened('split-40-a', async () => {
    const checkout = await trainCheckout(repo, [12, 15]);
    const sha = pushTrain(checkout.cwd, checkout.main, checkout.heads);
    const pulls = [
      feeder(checkout, 12),
      feeder(checkout, 15),
      { number: 40, head: 'train', sha },
    ];
    const { env } = await startTrain(checkout, {
      ...trainStore(checkout, pulls),
      'runs/900.json': failedRun(sha),
    });
    return { cwd: checkout.cwd, env };
  });

  /** The line names the train and the run that failed. A click shows each build so far, with how its run went and its minutes (#2739). */
  test('It says it was split from #40 after run 900 failed, and lists #40’s failed build of 10 minutes', async () => {
    const { line, builds } = lineage();
    expect(await line.textContent({ timeout: timeLeft() })).toBe(
      'split from #40 (run 900, failed)',
    );
    await line.click({ timeout: timeLeft() });
    expect(await builds.allInnerTexts()).toEqual([
      expect.stringMatching(/#40 .*failed, run 900 10 min/),
      expect.stringMatching(/^split-40-a #\d+ .*#12$/),
    ]);
  });
});

/** Trains built while tf kept no record, as before #2720, or by a tf on another machine (#2739). */
describe('A split tf has no record of', () => {
  warmTrain(repo);
  const lineage = opened('split-40-a', async () => {
    const checkout = await trainCheckout(repo, [12, 15]);
    const { cwd, main, heads } = checkout;
    const failed = pushTrain(cwd, main, heads);
    const half = pushTrain(
      cwd,
      main,
      new Map([[12, heads.get(12) ?? '']]),
      'split-40-a',
    );
    const { env } = await startTrain(checkout, {
      ...trainStore(checkout, [
        feeder(checkout, 12),
        feeder(checkout, 15),
        { number: 41, head: 'split-40-a', sha: half },
      ]),
      'runs/900.json': failedRun(failed),
      'runs/941.json': testing(941, 'split-40-a', half, 41),
    });
    return { cwd, env };
  });

  /** Its name, the synced runs and git still say where it came from, so its line reads the same. */
  test('It still says it was split from #40 after run 900 failed', async () => {
    expect(await lineage().line.textContent({ timeout: timeLeft() })).toBe(
      'split from #40 (run 900, failed)',
    );
  });
});

/** A second train for pull requests that waited over 30 minutes behind one in flight (#2618). One such train showed nothing on why it was there (#2720). */
describe('A train started beside another', () => {
  warmTrain(repo);
  const lineage = opened('train-2', async () => {
    const checkout = await trainCheckout(repo, [12, 13, 14], {
      clash: [13, 14],
      committed: new Date(Date.now() - 60 * 60_000),
    });
    const { cwd, main, heads } = checkout;
    const sha = pushTrain(cwd, main, new Map([[12, heads.get(12) ?? '']]));
    const pulls = [
      ...[12, 13, 14].map(number => feeder(checkout, number)),
      { number: 40, head: 'train', sha },
    ];
    const { env } = await startTrain(checkout, {
      ...trainStore(checkout, pulls),
      'runs/900.json': testing(900, 'train', sha, 40),
    });
    return { cwd, env };
  });

  /** The line names the train it runs beside. A click shows #14, which conflicts with #13, as left out and why. */
  test('It says it was started beside #40, and lists #14 as left out for a conflict', async () => {
    const { line, leftOut } = lineage();
    expect(await line.textContent({ timeout: timeLeft() })).toBe(
      'started beside #40',
    );
    await line.click({ timeout: timeLeft() });
    expect(await leftOut.allInnerTexts()).toEqual(['#14 left out: conflict']);
  });
});
