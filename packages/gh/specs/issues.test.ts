/** The sync writes each issue GitHub reports changed to `issues/<n>.json`, the shape the issues and issue_comments tables read. */
import { afterEach, describe, expect, test } from 'vitest';
import { github, issueNode, listed } from './github.ts';

let gh: Awaited<ReturnType<typeof github>>;
afterEach(() => gh?.stop());

/** An issue as GitHub lists it lands on disk with its comments, labels, parent and open blockers. */
describe('issues', () => {
  /** Every field the issue tables need comes from one GraphQL read. */
  test('It writes a changed issue with its comments, parent and open blockers', async () => {
    gh = await github();
    await gh.rest('GET', '/issues\\?state=all.*', { body: [listed(3)] });
    await gh.item(
      3,
      issueNode(3, {
        title: 'Fix the pane',
        labels: { nodes: [{ name: 'claim' }] },
        parent: { number: 1 },
        blockedBy: {
          nodes: [
            { number: 2, state: 'OPEN' },
            { number: 4, state: 'CLOSED' },
          ],
        },
        comments: {
          nodes: [
            {
              databaseId: 9,
              body: 'on it',
              url: 'u9',
              createdAt: '2026-12-14T01:00:00Z',
              updatedAt: '2026-12-14T01:00:00Z',
              author: { kind: 'Bot', login: 'tf[bot]' },
            },
          ],
        },
      }),
    );
    await gh.start().cycle();
    expect(await gh.file('issues/3.json')).toEqual({
      number: 3,
      id: 1003,
      title: 'Fix the pane',
      body: '',
      state: 'open',
      labels: ['claim'],
      author: 'kevin',
      url: 'https://github.com/acme/widgets/issues/3',
      createdAt: '2026-12-14T00:00:00Z',
      updatedAt: '2026-12-14T00:00:00Z',
      closedAt: null,
      parent: 1,
      blockedBy: 1,
      blockers: [2],
      stateReason: null,
      comments: [
        { issue: 3, id: 9, body: 'on it', author: 'tf[bot]', url: 'u9', createdAt: '2026-12-14T01:00:00Z', updatedAt: '2026-12-14T01:00:00Z', bot: true },
      ],
    });
  });

  /** An empty store reads the open issues too, however old, so the pane starts with all of them. */
  test('It reads every open issue on its first read', async () => {
    gh = await github();
    await gh.rest('GET', '/issues\\?state=open.*', { body: [listed(5, '2020-01-01T00:00:00Z')] });
    await gh.item(5, issueNode(5));
    await gh.start().cycle();
    expect((await gh.file('issues/5.json'))?.number).toBe(5);
  });

  /** After the first read, it asks GitHub only for what changed since the newest change it has. */
  test('It asks for changes since its cursor once it has one', async () => {
    gh = await github();
    await gh.rest('GET', '/issues\\?state=all.*', { body: [listed(3, '2026-12-14T10:00:00Z')] });
    await gh.item(3, issueNode(3));
    const sync = gh.start();
    await sync.cycle();
    await sync.cycle();
    const lists = (await gh.requests()).filter(request => request.url.includes('/issues?state=all'));
    expect(decodeURIComponent(lists.at(-1)?.url ?? '')).toContain('since=2026-12-14T09:59:00.000Z');
  });

  /** A closed issue keeps why it closed, which the pane shows as done or not planned. */
  test('It writes a closed issue with its reason', async () => {
    gh = await github();
    await gh.rest('GET', '/issues\\?state=all.*', { body: [listed(6)] });
    await gh.item(6, issueNode(6, { state: 'CLOSED', stateReason: 'NOT_PLANNED', closedAt: '2026-12-14T02:00:00Z' }));
    await gh.start().cycle();
    expect(await gh.file('issues/6.json')).toMatchObject({ state: 'closed', stateReason: 'not_planned', closedAt: '2026-12-14T02:00:00Z' });
  });
});
