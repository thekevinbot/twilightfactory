/**
 * An agent whose pull request merged has its later commits go to a new pull request into main, since the merged branch
 * takes no more work (#1883, #1894). tf learns of the merge from the sync's copy of GitHub, never a read of its own
 * (#3388, #3396).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import {
  openPull,
  startTrain,
  trainStore,
  warmTrain,
} from '../../../utils/train.ts';
import { git, trainCheckout } from '../../../utils/train-git.ts';

const repo = 'acme/widgets';
warmTrain(repo);

const waitFor = async (done: () => Promise<boolean>, ms: number) => {
  const deadline = Date.now() + ms;
  while (!(await done()) && Date.now() < deadline) {
    await new Promise(resolve => {
      setTimeout(resolve, 25);
    });
  }
};

// Pull request #40 from issue-12 merged at its pushed head, or closed with `state`; its agent, in `agent`, made one
// more commit after.
const world = async (agent: object, state = 'merged') => {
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
  const merged = git(dir, 'rev-parse', 'HEAD');
  git(dir, 'push', '-q', 'origin', 'HEAD:refs/heads/issue-12');
  writeFileSync(path.join(dir, 'after.txt'), 'after\n');
  git(dir, 'add', 'after.txt');
  git(dir, 'commit', '-q', '-m', 'Edit after the merge');
  const head = git(dir, 'rev-parse', 'HEAD');
  mkdirSync(path.join(dir, '.state', 'pr'), { recursive: true });
  writeFileSync(path.join(dir, '.state', '.gitignore'), '*\n');
  writeFileSync(
    path.join(dir, '.state', 'pr', 'agent.json'),
    JSON.stringify(agent),
  );
  const loop = await startTrain(checkout, {
    ...trainStore(checkout, []),
    'pull-requests/40.json': openPull(repo, 40, 'issue-12', merged, {
      state,
      mergedAt: state === 'merged' ? '2026-12-01T00:00:00Z' : null,
      fixes: [12],
    }),
  });
  return { checkout, dir, merged, head, loop };
};

const pulls = `POST https://api.github.com/repos/${repo}/pulls`;

// The pull requests tf opened, by their bodies.
const opened = async (loop: Awaited<ReturnType<typeof world>>['loop']) =>
  (await loop.github.requests())
    .filter(({ method, absoluteUrl }) => `${method} ${absoluteUrl}` === pulls)
    .map(({ body }) => JSON.parse(String(body)) as Record<string, unknown>);

/** Pull request #40 from issue-12 merged at its pushed head; its agent made one more commit. */
describe('An agent whose pull request merged', () => {
  /** Its commit goes to a new pull request named after the merged one, and the merged branch is left alone. */
  test('It opens a follow-up pull request into main from the store’s merge alone', async () => {
    const { checkout, merged, head, loop } = await world({
      state: 'complete',
      tries: 1,
    });
    await waitFor(async () => (await loop.pullWrites()).includes(pulls), 800);
    const [pull] = await opened(loop);
    expect(pull).toMatchObject({ base: 'main', title: 'Follow up #40' });
    expect(String(pull?.body)).toContain('Edit after the merge');
    expect(String(pull?.body)).toContain('Refs #12');
    expect(checkout.branch(String(pull?.head))).toBe(head);
    expect(checkout.branch('issue-12')).toBe(merged);
    const reads = (await loop.github.requests()).filter(
      ({ method, absoluteUrl }) =>
        method === 'GET' && absoluteUrl.includes('/pulls'),
    );
    expect(reads).toEqual([]);
  });

  /**
   * A pull request that merged while its agent works has the agent stopped, so it does no more work on a merged branch
   * (#1836). Its commits are kept and go to a new pull request into main (#1886). The merge comes from the store alone,
   * so a merge made while tf was down counts too (#1859, #3388).
   */
  test('It stops an agent still working on a merged pull request and sends its commits to a new one', async () => {
    const { checkout, merged, head, loop } = await world({
      state: 'working',
      tries: 1,
      pid: process.pid,
    });
    await waitFor(async () => (await opened(loop)).length > 0, 800);
    expect(loop.output()).toMatch(/^agent: stop \{"name":"pr #40"\}$/m);
    expect(git(checkout.cwd, 'rev-parse', 'refs/tf/undelivered/issue-12')).toBe(
      head,
    );
    expect(await opened(loop)).toMatchObject([
      { base: 'main', title: 'Follow up #40' },
    ]);
    expect(checkout.branch('issue-12')).toBe(merged);
  });
});

/**
 * Closing a pull request stops the agent working on it, since a closed pull request has no more work (#1836, #2377). tf
 * learns of the close from the sync's copy of GitHub, not from a read of its own (#3388).
 */
describe('An agent whose pull request closed', () => {
  /** Pull request #40 closed unmerged while its agent works; tf asks its mod to stop that agent. */
  test('It stops the agent working on a closed pull request', async () => {
    const { loop } = await world(
      { state: 'working', tries: 1, pid: process.pid },
      'closed',
    );
    await waitFor(
      async () => /^agent: stop \{"name":"pr #40"\}$/m.test(loop.output()),
      800,
    );
    expect(loop.output()).toMatch(/^agent: stop \{"name":"pr #40"\}$/m);
  });
});
