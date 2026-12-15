/**
 * A scheduled agent that sets `merged` gets a brief of each pull request merged since its last run, with the pull
 * request's body and the issue it closed, so the review agent reads what landed without `gh` (#2604). The bodies come
 * from the sync's copy of GitHub (#3396): tf reads no pull requests or issues itself.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { openPull, startTrain, trainStore } from '../../../utils/train.ts';
import { git, trainCheckout } from '../../../utils/train-git.ts';

const repo = 'acme/widgets';

const waitFor = async (done: () => boolean, ms: number) => {
  const deadline = Date.now() + ms;
  while (!done() && Date.now() < deadline) {
    await new Promise(resolve => {
      setTimeout(resolve, 25);
    });
  }
};

/** Pull request #11 from issue-11 landed on a train, and the review agent's first run is due. */
describe('A new run of an agent that sets merged', () => {
  /** The brief carries #11's title and body from the store, and the body of issue #101 it closed. */
  test('Its brief carries each merged pull request’s body and closed issue from the store', async () => {
    const checkout = await trainCheckout(repo, []);
    const { cwd } = checkout;
    mkdirSync(path.join(cwd, 'agents', 'review'), { recursive: true });
    writeFileSync(
      path.join(cwd, 'agents', 'review', 'agent.json'),
      JSON.stringify({
        name: 'review',
        label: 'review',
        cron: '0 0 1 1 *',
        merged: true,
      }),
    );
    writeFileSync(
      path.join(cwd, 'agents', 'review', 'system.md'),
      'Review what merged.\n',
    );
    git(cwd, 'add', 'agents');
    git(cwd, 'commit', '-q', '-m', 'agents');
    git(cwd, 'checkout', '-q', '-b', 'issue-11');
    writeFileSync(path.join(cwd, 'rank.ts'), 'export const rank = 1;\n');
    git(cwd, 'add', 'rank.ts');
    git(cwd, 'commit', '-q', '-m', 'Rank the brief');
    git(cwd, 'checkout', '-q', '-b', 'train', 'main');
    git(
      cwd,
      'merge',
      '-q',
      '--no-ff',
      '-m',
      'Train: pull request #11 from issue-11',
      'issue-11',
    );
    git(cwd, 'checkout', '-q', 'main');
    git(
      cwd,
      'merge',
      '-q',
      '--no-ff',
      '-m',
      'Merge pull request #20 from owner/train',
      'train',
    );
    git(cwd, 'push', '-q', 'origin', 'HEAD:main');
    git(cwd, 'fetch', '-q', 'origin');
    const loop = await startTrain(checkout, {
      ...trainStore(checkout, []),
      'pull-requests/11.json': openPull(repo, 11, 'issue-11', 'h11', {
        state: 'merged',
        title: 'Rank the brief',
        body: 'Ranks it.\n\nFixes #101',
        fixes: [101],
      }),
      'issues/101.json': {
        number: 101,
        title: 'Give the agent a brief',
        body: 'Issue one-oh-one body.',
        state: 'closed',
        labels: [],
        author: 'thekevinscott',
        url: `https://github.com/${repo}/issues/101`,
        createdAt: '2026-12-14T00:00:00Z',
      },
    });
    const brief = path.join(
      cwd,
      '.worktrees',
      'agent-review',
      '.state',
      'merged',
      'brief.md',
    );
    await waitFor(() => existsSync(brief), 800);
    const text = readFileSync(brief, 'utf8');
    expect(text).toContain('## #11 Rank the brief');
    expect(text).toContain('Ranks it.');
    expect(text).toContain('### Issue #101: Give the agent a brief');
    expect(text).toContain('Issue one-oh-one body.');
    const reads = (await loop.github.requests()).filter(
      ({ method, absoluteUrl }) =>
        method === 'GET' && /\/(?:pulls|issues)\b/.test(absoluteUrl),
    );
    expect(reads).toEqual([]);
  });
});
