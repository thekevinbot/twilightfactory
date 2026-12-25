/**
 * An issue whose agent delivered, its pull request open and waiting on a train. Most open issues sit there, and a read of
 * GitHub for each on every look once spent the shared rate limit (#2956).
 */
import { describe, expect, test } from 'vitest';
import { commit, finished } from '../../../utils/delivery.ts';
import { warmTrain } from '../../../utils/train.ts';
import { git } from '../../../utils/train-git.ts';

const refreshMs = 50;
warmTrain('acme/widgets', { merge: 'train', refreshMs });

/** Issue #12 with its pull request #40 open at the agent's last commit. */
describe('A delivered issue', () => {
  const finishedAgent = finished({
    merge: 'train',
    refreshMs,
    commits: dir => {
      commit(dir, 'a.txt', 'a\n', 'Fix the thing');
      git(dir, 'push', '-q', 'origin', 'HEAD:refs/heads/issue-12');
    },
    open: dir => git(dir, 'rev-parse', 'HEAD'),
  });

  /** The sync's copy already shows the pull request, so tf asks GitHub nothing, and opens and changes nothing (#2956). */
  test('costs no read of GitHub, however often tf looks', async () => {
    const { github, ticks, opened, edited } = await finishedAgent();
    expect(await ticks(3)).toBe(true);
    expect(
      (await github.requests()).filter(
        ({ method, absoluteUrl, body }) =>
          method === 'GET' ||
          (absoluteUrl.endsWith('/graphql') &&
            !/^\s*mutation\b/.test(JSON.parse(body).query)),
      ),
    ).toEqual([]);
    expect(await opened()).toEqual([]);
    expect(await edited()).toEqual([]);
  });
});
