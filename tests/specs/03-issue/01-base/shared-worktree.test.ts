/**
 * An issue and its pull request share `.worktrees/issue-<N>`, and one agent at a time works there (#1489). tf reads the
 * other agent's state file from that worktree into each machine (#1537). Run through `tf run` with the issues in the
 * sync's store, reading the agents it asks the mod to start and what it writes to GitHub (#2370, #3396).
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { startTrain, trainStore, warmTrain } from '../../../utils/train.ts';
import { git, trainCheckout } from '../../../utils/train-git.ts';

const repo = 'acme/widgets';
warmTrain(repo);

const claimed = (number: number) => ({
  number,
  title: `Issue ${number}`,
  body: '',
  state: 'open',
  labels: ['claim'],
  author: 'thekevinbot',
  url: `https://github.com/${repo}/issues/${number}`,
  createdAt: '2026-12-14T00:00:00Z',
});

const waitFor = async (done: () => boolean, ms: number) => {
  const deadline = Date.now() + ms;
  while (!done() && Date.now() < deadline) {
    await new Promise(resolve => {
      setTimeout(resolve, 25);
    });
  }
};

/** Issue #12's pull request agent works in `.worktrees/issue-12` while #12 and #13 are both claimed. */
describe('A claimed issue beside its pull request agent', () => {
  /**
   * The issue never writes a state file of its own, launches nothing and writes nothing to GitHub (#1499). #13, claimed
   * with no agent beside it, starts one, which shows the issue machines ran.
   */
  test('A claimed issue starts no agent while its pull request agent works in the worktree', async () => {
    const checkout = await trainCheckout(repo, []);
    const dir = path.join(checkout.cwd, '.worktrees', 'issue-12');
    git(checkout.cwd, 'worktree', 'add', '-q', dir, '-b', 'issue-12');
    const prState = path.join(dir, '.state', 'pr', 'agent.json');
    mkdirSync(path.dirname(prState), { recursive: true });
    writeFileSync(path.join(dir, '.state', '.gitignore'), '*\n');
    writeFileSync(
      prState,
      JSON.stringify({ state: 'working', pid: process.pid, tries: 1 }),
    );
    const loop = await startTrain(checkout, {
      ...trainStore(checkout, []),
      'issues/12.json': claimed(12),
      'issues/13.json': claimed(13),
    });
    const started = () =>
      loop.starts().map(({ kind, number }) => `${kind} #${number}`);
    await waitFor(() => started().includes('issue #13'), 800);
    expect(started()).toEqual(['issue #13']);
    expect(existsSync(path.join(dir, '.state', 'agent', 'agent.json'))).toBe(
      false,
    );
    expect(
      (await loop.github.writes()).filter(write =>
        /\/issues\/12\b/.test(write),
      ),
    ).toEqual([]);
  });
});
