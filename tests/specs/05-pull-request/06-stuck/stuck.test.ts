/** A pull request GitHub has blocked long after its checks passed shows as stuck in its issue's row, read from the sync's store (#1274, #3396). */
import { afterEach, beforeEach, expect, test } from 'vitest';
import { mainRun } from '../../../utils/store.ts';
import { openPull, startTrain, warmTrain } from '../../../utils/train.ts';
import { trainCheckout } from '../../../utils/train-git.ts';
import { serveWebPane } from '../../../utils/web-pane.ts';
import { polled } from '../../../utils/until.ts';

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

const ISSUES = [
  { issue: 91, pull: 92, blockedFor: 60 },
  { issue: 93, pull: 94, blockedFor: 1 },
];

// Both issues' rows, once one shows as stuck: the pane may draw an issue before tf has read its pull request.
const issueRows = async () => {
  const checkout = await trainCheckout(repo, []);
  const sha = checkout.main;
  await startTrain(checkout, {
    'main.json': { branch: 'main', sha },
    'runs/1.json': mainRun(1, sha),
    ...Object.fromEntries(
      ISSUES.flatMap(({ issue, pull }) => [
        [
          `issues/${issue}.json`,
          {
            number: issue,
            title: 'Widget',
            body: '',
            state: 'open',
            labels: [],
            author: 'thekevinbot',
            url: `https://github.com/${repo}/issues/${issue}`,
            createdAt: '2026-12-14T00:00:00Z',
          },
        ],
        [
          `pull-requests/${pull}.json`,
          openPull(repo, pull, `issue-${issue}`, `h${pull}`, {
            autoMerge: true,
            autoMergeAt: '2026-12-14T00:00:00Z',
            fixes: [issue],
          }),
        ],
      ]),
    ),
    'merge-states.json': {
      readAt: new Date().toISOString(),
      pullRequests: ISSUES.map(({ pull, blockedFor }) => ({
        number: pull,
        head: `h${pull}`,
        mergeable: 'mergeable',
        mergeStateStatus: 'BLOCKED',
        blockedSince: ago(blockedFor),
      })),
    },
  });
  return polled(
    async () => {
      const response = await fetch(new URL('api/pane', site.url));
      const { state } = (await response.json()) as { state: { issues: Row[] } };
      return state.issues;
    },
    issues =>
      issues.length === ISSUES.length &&
      issues.every(({ pullRequests }) => pullRequests.length > 0) &&
      issues.some(({ status }) => status === 'STUCK'),
    700,
  );
};

/** Pull request #92 has auto-merge on and its checks passed an hour ago, yet GitHub still blocks it: some rule holds it. */
test('It marks an issue stuck when its pull request has been blocked for an hour', async () => {
  expect(await issueRows()).toContainEqual(
    expect.objectContaining({
      number: 91,
      status: 'STUCK',
      pullRequests: [92],
    }),
  );
});

/** Checks that passed a minute ago leave GitHub time to merge, so the row stays a plain open pull request. */
test('It leaves an issue in review while its pull request was blocked only a minute', async () => {
  expect(await issueRows()).toContainEqual(
    expect.objectContaining({ number: 93, status: 'PR', pullRequests: [94] }),
  );
});
