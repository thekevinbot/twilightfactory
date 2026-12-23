/**
 * One open pull request per issue (#511): when a second one fixes an issue tf has a worktree for, tf closes the older
 * and says which it keeps. tf reads the open pull requests from the sync's store (#3396).
 */
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { until } from '../../../utils/delivery.ts';
import {
  openPull,
  startTrain,
  trainStore,
  warmTrain,
} from '../../../utils/train.ts';
import { git, trainCheckout } from '../../../utils/train-git.ts';

const repo = 'acme/widgets';
warmTrain(repo, { refreshMs: 100 });

const CLOSES = `PATCH https://api.github.com/repos/${repo}/pulls/`;

/** #95 and the newer #97 both close issue #91, and so does the draft #93. */
describe('Two open pull requests for one issue', () => {
  /** The newest stays. A draft isn't ready, so tf leaves it alone. */
  test('tf closes the older one, naming the one it keeps', async () => {
    const checkout = await trainCheckout(repo, []);
    const { cwd, main } = checkout;
    mkdirSync(path.join(cwd, '.worktrees'), { recursive: true });
    git(cwd, 'worktree', 'add', '-q', '.worktrees/issue-91', '-b', 'issue-91');
    const fixes = (number: number, draft = false) => ({
      [`pull-requests/${number}.json`]: openPull(
        repo,
        number,
        `fix-${number}`,
        main,
        { closes: [91], fixes: [91], draft, mergeable: 'conflicting' },
      ),
    });
    const { github, pullWrites } = await startTrain(checkout, {
      ...trainStore(checkout, []),
      ...fixes(93, true),
      ...fixes(95),
      ...fixes(97),
    });
    await until(
      async () => (await pullWrites()).some(write => write.startsWith(CLOSES)),
      800,
    );
    const closed = (await pullWrites()).filter(write =>
      write.startsWith(CLOSES),
    );
    expect(new Set(closed)).toEqual(new Set([`${CLOSES}95`]));
    const comment = (await github.requests()).find(
      ({ method, absoluteUrl }) =>
        method === 'POST' && absoluteUrl.endsWith('/issues/95/comments'),
    );
    expect(comment?.body).toContain('#97 is the newer one that fixes #91');
  });
});
