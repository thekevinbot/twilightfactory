/**
 * A closed issue's agent delivers nothing (#1497): its commits are never pushed and no pull request opens. tf stops an
 * agent still working on it and removes the worktree and branch, so `.worktrees/` doesn't fill with finished work. tf
 * learns the issue closed from the sync's store (#3396).
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { startTrain, trainStore, warmTrain } from '../../../utils/train.ts';
import { git, trainCheckout } from '../../../utils/train-git.ts';

const repo = 'acme/widgets';
warmTrain(repo);

const waitFor = async (done: () => boolean, ms: number) => {
  const deadline = Date.now() + ms;
  while (!done() && Date.now() < deadline) {
    await new Promise(resolve => {
      setTimeout(resolve, 25);
    });
  }
};

// Issue #12 closed while its agent, in `agent`, had one commit in .worktrees/issue-12.
const world = async (agent: object) => {
  const checkout = await trainCheckout(repo, []);
  const dir = path.join(checkout.cwd, '.worktrees', 'issue-12');
  git(
    checkout.cwd,
    'worktree',
    'add',
    '-q',
    dir,
    '-b',
    'issue-12',
    'origin/main',
  );
  writeFileSync(path.join(dir, 'fix.txt'), 'fix\n');
  git(dir, 'add', 'fix.txt');
  git(dir, 'commit', '-q', '-m', 'Fix the thing');
  mkdirSync(path.join(dir, '.state', 'agent'), { recursive: true });
  writeFileSync(path.join(dir, '.state', '.gitignore'), '*\n');
  const state = path.join(dir, '.state', 'agent', 'agent.json');
  writeFileSync(state, JSON.stringify(agent));
  const loop = await startTrain(checkout, {
    ...trainStore(checkout, []),
    'issues/12.json': {
      number: 12,
      title: 'Widget',
      body: '',
      state: 'closed',
      labels: [],
      author: 'thekevinbot',
      url: `https://github.com/${repo}/issues/12`,
      createdAt: '2026-12-14T00:00:00Z',
    },
  });
  const removed = async () => {
    await waitFor(
      () =>
        !(existsSync(dir) || git(checkout.cwd, 'branch', '--list', 'issue-12')),
      800,
    );
    return !(
      existsSync(dir) || git(checkout.cwd, 'branch', '--list', 'issue-12')
    );
  };
  return { checkout, dir, state, loop, removed };
};

/** Issue #12 closed before tf delivered its agent's commit. */
describe('A closed issue', () => {
  /** A finished agent's commit stays off the origin, no pull request opens, and the worktree and branch go. */
  test("It leaves a finished agent's commit undelivered and removes its worktree", async () => {
    const { checkout, loop, removed } = await world({
      state: 'complete',
      tries: 1,
    });
    expect(await removed()).toBe(true);
    expect(checkout.branch('issue-12')).toBe('');
    expect(await loop.pullWrites()).toEqual([]);
  });

  /** tf asks the mod to stop a working agent, delivers nothing and removes the worktree; nothing starts it again. */
  test('It stops a working agent, delivers nothing, and removes its worktree', async () => {
    const { checkout, loop, removed } = await world({
      state: 'working',
      tries: 1,
      pid: process.pid,
    });
    expect(await removed()).toBe(true);
    expect(loop.output()).toMatch(/^agent: stop \{"name":"issue #12"\}$/m);
    expect(checkout.branch('issue-12')).toBe('');
    expect(await loop.pullWrites()).toEqual([]);
    expect(loop.starts().filter(({ number }) => number === 12)).toEqual([]);
  });
});
