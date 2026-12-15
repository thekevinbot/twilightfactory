/** The sync writes each pull request GitHub reports changed to `pull-requests/<n>.json`, and the open ones' merge states to `merge-states.json`. */
import { afterEach, describe, expect, test } from 'vitest';
import { github, listed, pullNode } from './github.ts';

let gh: Awaited<ReturnType<typeof github>>;
afterEach(() => gh?.stop());

const comment = (id: number, body: string, login = 'kevin', kind = 'User') => ({
  databaseId: id,
  body,
  url: `u${id}`,
  createdAt: '2026-12-14T01:00:00Z',
  author: { kind, login },
});

/** A pull request lands on disk with everything tf's pull-request tables read: comments, review comments, files, auto-merge. */
describe('pull requests', () => {
  /** One GraphQL read and one files read give the whole record. */
  test('It writes an open pull request with its comments, review comments and files', async () => {
    gh = await github();
    await gh.rest('GET', '/issues\\?state=all.*', { body: [listed(7, undefined, true)] });
    await gh.rest('GET', '/pulls/7/files.*', { body: [{ filename: 'src/a.ts', additions: 2, deletions: 1, patch: '@@ -1 +1 @@' }] });
    await gh.item(
      7,
      pullNode(7, {
        labels: { nodes: [{ name: 'tf' }] },
        autoMergeRequest: { enabledAt: '2026-12-14T03:00:00Z' },
        closingIssuesReferences: { nodes: [{ number: 3 }, { number: 3 }] },
        comments: { nodes: [comment(11, 'looks good'), comment(12, 'pushed', 'tf[bot]', 'Bot')] },
        reviewThreads: { nodes: [{ comments: { nodes: [{ ...comment(13, 'rename this'), path: 'src/a.ts' }] } }] },
      }),
    );
    await gh.start().cycle();
    expect(await gh.file('pull-requests/7.json')).toEqual({
      number: 7,
      nodeId: 'PR_7',
      title: 'Pull request 7',
      body: '',
      url: 'https://github.com/acme/widgets/pull/7',
      author: 'thekevinbot',
      owner: 'acme',
      head: 'issue-7',
      base: 'main',
      headSha: 'head7',
      state: 'open',
      draft: false,
      autoMerge: true,
      autoMergeAt: '2026-12-14T03:00:00Z',
      labels: ['tf'],
      mergeable: 'mergeable',
      createdAt: '2026-12-14T00:00:00Z',
      updatedAt: '2026-12-14T00:00:00Z',
      closedAt: null,
      mergedAt: null,
      mergeCommit: null,
      fixes: [3],
      comments: [
        { id: 11, kind: 'comment', author: 'kevin', body: 'looks good', url: 'u11', createdAt: '2026-12-14T01:00:00Z', bot: false },
        { id: 12, kind: 'comment', author: 'tf[bot]', body: 'pushed', url: 'u12', createdAt: '2026-12-14T01:00:00Z', bot: true },
        { id: 13, kind: 'review', author: 'kevin', body: 'rename this', url: 'u13', createdAt: '2026-12-14T01:00:00Z', bot: false, path: 'src/a.ts' },
      ],
      files: [{ path: 'src/a.ts', additions: 2, deletions: 1, patch: '@@ -1 +1 @@' }],
    });
  });

  /** A merged pull request keeps its merge commit and drops its files, which only open ones need. */
  test('It writes a merged pull request with its merge commit and no files', async () => {
    gh = await github();
    await gh.rest('GET', '/issues\\?state=all.*', { body: [listed(8, undefined, true)] });
    await gh.item(8, pullNode(8, { state: 'MERGED', mergedAt: '2026-12-14T05:00:00Z', closedAt: '2026-12-14T05:00:00Z', mergeCommit: { oid: 'merge8' } }));
    await gh.start().cycle();
    expect(await gh.file('pull-requests/8.json')).toMatchObject({
      state: 'merged',
      mergedAt: '2026-12-14T05:00:00Z',
      closedAt: '2026-12-14T05:00:00Z',
      mergeCommit: 'merge8',
      files: [],
    });
    expect((await gh.requests()).some(request => request.url.includes('/pulls/8/files'))).toBe(false);
  });

  /** A pull request's files are read again only when its head moves, since they can't change otherwise. */
  test('It reads files again only when the head moves', async () => {
    gh = await github();
    await gh.rest('GET', '/issues\\?state=all.*', { body: [listed(9, undefined, true)] });
    await gh.rest('GET', '/pulls/9/files.*', { body: [{ filename: 'a', additions: 1, deletions: 0 }] });
    await gh.item(9, pullNode(9));
    const sync = gh.start();
    await sync.cycle();
    await sync.cycle();
    await gh.item(9, pullNode(9, { headRefOid: 'head9b' }));
    await sync.cycle();
    const reads = (await gh.requests()).filter(request => request.url.includes('/pulls/9/files'));
    expect(reads).toHaveLength(2);
  });

  /** The train and the pull-request machine read whether each open pull request conflicts from one file. */
  test('It writes the open pull requests merge states', async () => {
    gh = await github();
    await gh.openPulls([
      { number: 12, headRefOid: 'h12', mergeable: 'CONFLICTING', mergeStateStatus: 'DIRTY' },
      { number: 10, headRefOid: 'h10', mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN' },
    ]);
    await gh.start().cycle();
    expect((await gh.file('merge-states.json'))?.pullRequests).toEqual([
      { number: 10, head: 'h10', mergeable: 'mergeable', mergeStateStatus: 'CLEAN' },
      { number: 12, head: 'h12', mergeable: 'conflicting', mergeStateStatus: 'DIRTY' },
    ]);
  });

  /** GitHub computes mergeability lazily; while any is unknown the next cycle asks again. */
  test('It reads merge states again while one is unknown', async () => {
    gh = await github();
    await gh.openPulls([{ number: 10, headRefOid: 'h10', mergeable: 'UNKNOWN', mergeStateStatus: 'UNKNOWN' }]);
    const sync = gh.start();
    await sync.cycle();
    await gh.openPulls([{ number: 10, headRefOid: 'h10', mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN' }]);
    await sync.cycle();
    expect((await gh.file('merge-states.json'))?.pullRequests).toEqual([{ number: 10, head: 'h10', mergeable: 'mergeable', mergeStateStatus: 'CLEAN' }]);
  });

  /**
   * A pull request GitHub blocks with auto-merge on and its required checks passing is stuck after a while (#1274). The
   * sync says since when, so tf reads no GitHub to tell (#3396).
   */
  test('It writes since when a blocked pull request with auto-merge on has passed its required checks', async () => {
    gh = await github();
    await gh.openPulls([
      {
        number: 10,
        headRefOid: 'h10',
        mergeable: 'MERGEABLE',
        mergeStateStatus: 'BLOCKED',
        isDraft: false,
        autoMergeRequest: { enabledAt: '2026-12-14T03:00:00Z' },
      },
      { number: 12, headRefOid: 'h12', mergeable: 'MERGEABLE', mergeStateStatus: 'BLOCKED', isDraft: false, autoMergeRequest: null },
    ]);
    await gh.blocked(10, {
      isDraft: false,
      mergeStateStatus: 'BLOCKED',
      autoMergeRequest: { enabledAt: '2026-12-14T03:00:00Z' },
      commits: {
        nodes: [
          {
            commit: {
              committedDate: '2026-12-14T02:00:00Z',
              statusCheckRollup: {
                contexts: { nodes: [{ __typename: 'CheckRun', conclusion: 'SUCCESS', completedAt: '2026-12-14T04:00:00Z', isRequired: true }] },
              },
            },
          },
        ],
      },
    });
    await gh.start().cycle();
    expect((await gh.file('merge-states.json'))?.pullRequests).toEqual([
      { number: 10, head: 'h10', mergeable: 'mergeable', mergeStateStatus: 'BLOCKED', blockedSince: '2026-12-14T04:00:00Z' },
      { number: 12, head: 'h12', mergeable: 'mergeable', mergeStateStatus: 'BLOCKED' },
    ]);
  });
});
