/**
 * A pull request's new comment starts its agent, so review left on it gets acted on (#2377, #799), read from the sync's copy of GitHub (#3396): tf reads no
 * comments from GitHub itself.
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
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

const comment = (id: number, body: string, createdAt: string, bot = false) => ({
  id,
  kind: 'comment',
  author: bot ? 'ci-bot[bot]' : 'thekevinscott',
  body,
  url: `https://github.com/${repo}/pull/95#issuecomment-${id}`,
  createdAt,
  bot,
});

// Pull request #95 from `fix-widget`, its head committed long before `comments`, with tf's loop on it.
const commented = async (comments: ReturnType<typeof comment>[]) => {
  const checkout = await trainCheckout(repo, [95], {
    committed: new Date('2026-12-01T00:00:00Z'),
  });
  const sha = checkout.heads.get(95) ?? '';
  git(checkout.cwd, 'push', '-q', 'origin', `${sha}:refs/heads/fix-widget`);
  const store = trainStore(checkout, []);
  const loop = await startTrain(checkout, {
    ...store,
    'pull-requests/95.json': openPull(repo, 95, 'fix-widget', sha, {
      comments,
    }),
    'merge-states.json': {
      pullRequests: [
        {
          number: 95,
          head: sha,
          mergeable: 'MERGEABLE',
          mergeStateStatus: 'CLEAN',
        },
      ],
    },
  });
  return { checkout, loop };
};

const waitFor = async (done: () => boolean, ms: number) => {
  const deadline = Date.now() + ms;
  while (!done() && Date.now() < deadline) {
    await new Promise(resolve => {
      setTimeout(resolve, 25);
    });
  }
};

/** A comment newer than the pull request's head, from a person, is work for its agent. */
describe('A new comment on a pull request', () => {
  /**
   * tf starts the pull request's agent in its branch's worktree. Its task carries the comment, the branch, and where to
   * write a reply (#782). It has the agent merge main in even when git finds no conflict, as GitHub can call a pull
   * request conflicting that git merges cleanly, and looks again only at a new head (#844).
   */
  test('It starts the pull request’s agent with the comment in its task, and has it merge main in every time', async () => {
    const { checkout, loop } = await commented([
      comment(1, 'Please also handle a null input.', '2026-12-14T12:00:00Z'),
    ]);
    await waitFor(() => loop.starts().length > 0, 800);
    expect(
      loop.starts().map(({ kind, number, dir }) => ({ kind, number, dir })),
    ).toEqual([
      { kind: 'pr', number: 95, dir: `${checkout.cwd}/.worktrees/fix-widget` },
    ]);
    const { stdout } = await promisify(execFile)('tf', ['prompt', 'pr', '95'], {
      cwd: checkout.cwd,
      env: { ...process.env, ...loop.env },
    });
    expect(stdout).toContain('Please also handle a null input.');
    expect(stdout).toContain('on its branch `fix-widget`');
    expect(stdout).toContain('git merge origin/main');
    expect(stdout).toMatch(/Always merge it.*even when.*merges cleanly/);
    expect(stdout).toContain('.state/pr/comment.md');
  });

  /** A bot that comments after each push would restart the agent after every delivery (#799). */
  test('A bot’s comment starts no agent', async () => {
    const { loop } = await commented([
      comment(1, 'Coverage: 81%', '2026-12-14T12:00:00Z', true),
    ]);
    await new Promise(resolve => {
      setTimeout(resolve, 500);
    });
    expect(loop.starts()).toEqual([]);
  });
});
