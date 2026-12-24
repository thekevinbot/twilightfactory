/**
 * The system tab draws tf's system and train machines as their READMEs do, with the state each is in now lit, and counts
 * the open pull requests by where they stand (#2534). They sit here beside the numbers, off the trains tab (#3238). The
 * same answer counts how often pull requests break trains (#2817).
 */
import type { Page } from 'playwright-core';
import { beforeAll, describe, expect, test } from 'vitest';
import { HOUR, systemTab } from '../../../utils/system-tab.ts';
import {
  feeder,
  startTrain,
  trainRun,
  trainStore,
} from '../../../utils/train.ts';
import { pushTrain, trainCheckout } from '../../../utils/train-git.ts';
import { whenDone } from '../../../utils/when-done.ts';

const repo = 'acme/widgets';

// #11 and #12 ride `train`, which is testing; #13 waits; #14 conflicts; #16 failed alone on a split. Earlier today a
// train passed with #11 and #12 and one failed with #13 and #14. A failure 30 hours ago and #13's own run don't count.
const busyDay = (checkout: Awaited<ReturnType<typeof trainCheckout>>) => {
  const { cwd, heads, main } = checkout;
  const built = (name: string, riders: number[]) =>
    pushTrain(
      cwd,
      main,
      new Map(riders.map(number => [number, heads.get(number) ?? ''])),
      name,
    );
  const run = (
    id: number,
    branch: string,
    sha: string,
    conclusion: string | null,
    hours: number,
  ) => ({
    [`runs/${id}.json`]: trainRun(repo, id, branch, sha, {
      status: conclusion ? 'completed' : 'in_progress',
      conclusion,
      createdAt: new Date(Date.now() - hours * HOUR).toISOString(),
    }),
  });
  const train = built('train', [11, 12]);
  const split = built('split-39-a', [16]);
  return {
    ...trainStore(checkout, [
      ...[11, 12, 13, 16].map(number => feeder(checkout, number)),
      feeder(checkout, 14, 'CONFLICTING'),
      { number: 40, head: 'train', sha: train },
      { number: 41, head: 'split-39-a', sha: split },
    ]),
    ...run(906, 'train', train, null, 0),
    ...run(905, 'split-39-a', split, 'failure', 1),
    ...run(904, 'issue-13', heads.get(13) ?? '', 'skipped', 1),
    ...run(903, 'train', built('old-1', [13, 14]), 'failure', 3),
    ...run(902, 'train', built('old-2', [11, 12]), 'success', 4),
    ...run(901, 'train', built('old-3', [17]), 'failure', 30),
  };
};

/** One loop and one open tab for every test here. */
describe("The system tab's machines", () => {
  let page: Page;
  let url = '';
  beforeAll(async () => {
    const checkout = await trainCheckout(repo, [11, 12, 13, 14, 16, 17]);
    const { env } = await startTrain(checkout, busyDay(checkout));
    const tab = await systemTab(checkout.cwd, env);
    whenDone(tab.stop);
    ({ page } = tab);
    url = page.url();
    await page
      .locator('#system figure[data-machine="train"] g.node.current')
      .waitFor({ timeout: 20_000 });
    await page
      .locator('#system figure[data-machine="system"] g.node.current')
      .waitFor({ timeout: 20_000 });
  }, 60_000);

  const labels = (name: string, nodes: string) =>
    page
      .locator(`#system figure[data-machine="${name}"] svg ${nodes}`)
      .evaluateAll(all => all.map(node => (node.textContent ?? '').trim()));

  /** Every state the README names is drawn, with the questions that lead to it, so the picture is the whole machine (#2713). */
  test.for([
    ['system', ['FIX', 'GO', 'STOP'], 'STOP'],
    ['train', ['AUTO_MERGE', 'BUILD', 'NEXT', 'WAIT'], 'WAIT'],
  ] as const)(
    'the %s machine shows every state, with the current one lit',
    async ([name, states, current]) => {
      const nodes = await labels(name, 'g.node');
      expect(nodes.filter(label => /^[A-Z_]+$/.test(label)).toSorted()).toEqual(
        states,
      );
      expect(await labels(name, 'g.node.current')).toEqual([current]);
      expect(await labels(name, 'g.node:has(polygon)')).not.toEqual([]);
      expect(await labels(name, '.edgeLabel')).toContain('yes');
    },
  );

  /** Each open pull request counts once, by the train it rides or the reason it rides none (#2534). */
  test('the pull requests are counted by where they stand', async () => {
    const counts = await page
      .locator('#system .counts [data-kind="pull requests"] [data-state]')
      .evaluateAll(all =>
        all.map(each => [
          each.dataset.state,
          each.querySelector('dd')?.textContent,
        ]),
      );
    expect(counts.toSorted()).toEqual([
      ['conflicts with main', '1'],
      ['failed', '1'],
      ['testing', '2'],
      ['waiting for the next train', '1'],
    ]);
  });

  /** Kevin wants to see if broken pull requests are rising. The page no longer draws it (#3232); its API still answers (#2817, #2827). */
  test('the API counts who rode, who broke a train and which trains failed in a day', async () => {
    const answer = await fetch(new URL('/api/system', url));
    expect(await answer.json()).toMatchObject({
      breaks: { hours: 24, rode: 5, culprits: 1, failed: 1 },
    });
  });
});
