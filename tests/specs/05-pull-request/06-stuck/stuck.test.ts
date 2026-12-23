/** A pull request GitHub has blocked long after its checks passed shows as stuck in its issue's row, read from the sync's store (#1274, #3396). */
import { afterEach, beforeEach, expect, test } from 'vitest';
import { until } from '../../../utils/delivery.ts';
import { mainRun } from '../../../utils/store.ts';
import { openPull, startTrain, warmTrain } from '../../../utils/train.ts';
import { trainCheckout } from '../../../utils/train-git.ts';
import { serveWebPane } from '../../../utils/web-pane.ts';

const repo = 'acme/widgets';
const waiting = warmTrain(repo, { merge: 'main' });
let site: Awaited<ReturnType<typeof serveWebPane>>;
beforeEach(async () => {
  site = await serveWebPane(waiting());
}, 60_000);
afterEach(() => site.stop());

interface Row {
  number: number;
  status: string;
  pullRequests: number[];
}

const ago = (minutes: number) =>
  new Date(Date.now() - minutes * 60_000).toISOString();

const issueRow = async (blockedSince: string) => {
  const checkout = await trainCheckout(repo, []);
  const sha = checkout.main;
  await startTrain(checkout, {
    'main.json': { branch: 'main', sha },
    'runs/1.json': mainRun(1, sha),
    'issues/91.json': {
      number: 91,
      title: 'Widget',
      body: '',
      state: 'open',
      labels: [],
      author: 'thekevinbot',
      url: `https://github.com/${repo}/issues/91`,
      createdAt: '2026-12-14T00:00:00Z',
    },
    'pull-requests/92.json': openPull(repo, 92, 'issue-91', 'h92', {
      autoMerge: true,
      autoMergeAt: '2026-12-14T00:00:00Z',
      fixes: [91],
    }),
    'merge-states.json': {
      readAt: new Date().toISOString(),
      pullRequests: [
        {
          number: 92,
          head: 'h92',
          mergeable: 'mergeable',
          mergeStateStatus: 'BLOCKED',
          blockedSince,
        },
      ],
    },
  });
  let row: Row | undefined;
  await until(async () => {
    const response = await fetch(new URL('api/pane', site.url));
    const { state } = (await response.json()) as { state: { issues: Row[] } };
    row = state.issues.find(({ number }) => number === 91);
    return row !== undefined;
  }, 700);
  return row;
};

/** Pull request #92 has auto-merge on and its checks passed an hour ago, yet GitHub still blocks it: some rule holds it. */
test('It marks an issue stuck when its pull request has been blocked for an hour', async () => {
  expect(await issueRow(ago(60))).toMatchObject({
    status: 'STUCK',
    pullRequests: [92],
  });
});

/** Checks that passed a minute ago leave GitHub time to merge, so the row stays a plain open pull request. */
test('It leaves an issue in review while its pull request was blocked only a minute', async () => {
  expect(await issueRow(ago(1))).toMatchObject({
    status: 'PR',
    pullRequests: [92],
  });
});
