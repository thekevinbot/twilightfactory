/**
 * A pull request's new comment starts its agent, so review left on it gets acted on (#2377, #799), read from the sync's copy of GitHub (#3396): tf reads no
 * comments from GitHub itself.
 */
import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, test } from 'vitest';
import { given } from '../../../utils/given.ts';
import { beforeStart, looked } from '../../../utils/push.ts';
import {
  openPull,
  startTrain,
  trainStore,
  warmTrain,
} from '../../../utils/train.ts';
import { git, trainCheckout } from '../../../utils/train-git.ts';
import { settledAfter, until } from '../../../utils/until.ts';

const repo = 'acme/widgets';

const comment = (id: number, body: string, createdAt: string, bot = false) => ({
  id,
  kind: 'comment',
  author: bot ? 'ci-bot[bot]' : 'thekevinscott',
  body,
  url: `https://github.com/${repo}/pull/95#issuecomment-${id}`,
  createdAt,
  bot,
});

// tf's loop on `checkout`, with pull request #95 at `sha` holding `comments`.
const commented = (
  checkout: Parameters<typeof startTrain>[0],
  sha: string,
  comments: ReturnType<typeof comment>[],
) =>
  startTrain(checkout, {
    ...trainStore(checkout, []),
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

/** A comment newer than the pull request's head, from a person, is work for its agent. */
describe('A new comment on a pull request', () => {
  warmTrain(repo);
  // Pull request #95 from `fix-widget`, its head committed long before any comment.
  const open = given(async () => {
    const checkout = await trainCheckout(repo, [95], {
      committed: new Date('2026-12-01T00:00:00Z'),
    });
    const sha = checkout.heads.get(95) ?? '';
    git(checkout.cwd, 'push', '-q', 'origin', `${sha}:refs/heads/fix-widget`);
    return { checkout, sha };
  });

  /**
   * tf starts the pull request's agent in its branch's worktree. Its task carries the comment, the branch, and where to
   * write a reply (#782). It has the agent merge main in even when git finds no conflict, as GitHub can call a pull
   * request conflicting that git merges cleanly, and looks again only at a new head (#844). The look that finds the
   * comment makes the worktree and starts the agent, as the next one can be a minute away (#3396).
   */
  test('It starts the pull request’s agent with the comment in its task, and has it merge main in every time', async () => {
    const { checkout, sha } = open();
    const loop = await commented(checkout, sha, [
      comment(1, 'Please also handle a null input.', '2026-12-14T12:00:00Z'),
    ]);
    await until(() => loop.starts().length > 0);
    expect(
      loop.starts().map(({ kind, number, dir }) => ({ kind, number, dir })),
    ).toEqual([
      { kind: 'pr', number: 95, dir: `${checkout.cwd}/.worktrees/fix-widget` },
    ]);
    expect(beforeStart(loop.output())).not.toContain(looked(95));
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

  /** tf fetches the trains to see whether one names the pull request its culprit. That can fail, and the comment is still work. */
  test('It starts the agent while git cannot reach GitHub', async () => {
    const { checkout, sha } = open();
    git(checkout.cwd, 'fetch', '-q', 'origin');
    git(checkout.cwd, 'remote', 'set-url', 'origin', '/nowhere');
    const loop = await commented(checkout, sha, [
      comment(1, 'Please also handle a null input.', '2026-12-14T12:00:00Z'),
    ]);
    await until(() => loop.starts().length > 0);
    expect(loop.starts().map(({ number }) => number)).toEqual([95]);
  });

  /** A bot that comments after each push would restart the agent after every delivery (#799). */
  test('A bot’s comment starts no agent', async () => {
    const { checkout, sha } = open();
    const loop = await commented(checkout, sha, [
      comment(1, 'Coverage: 81%', '2026-12-14T12:00:00Z', true),
    ]);
    expect(await settledAfter(loop.output, /^watching: .*#95$/m)).toBe(true);
    expect(loop.starts()).toEqual([]);
  });
});

/** tf reads from git when a head was committed, to tell whether a comment came after it. */
describe('A comment on a head that git cannot fetch yet', () => {
  // The head arrives without an event, so tf finds it on a later look.
  warmTrain(repo, { refreshMs: 200 });
  const unfetched = given(async () => {
    const checkout = await trainCheckout(repo, []);
    const elsewhere = path.join(checkout.cwd, '../elsewhere');
    git(checkout.cwd, 'push', '-q', 'origin', 'HEAD:refs/heads/fix-widget');
    git(checkout.cwd, 'clone', '-q', checkout.origin, elsewhere);
    git(elsewhere, 'commit', '-q', '--allow-empty', '-m', 'Widget');
    return { checkout, elsewhere, sha: git(elsewhere, 'rev-parse', 'HEAD') };
  });

  /** Taken as new, a comment already acted on would start the agent again. Left for good, a new one would never be heard (#3396). */
  test('It starts no agent and says so, until the head arrives', async () => {
    const { checkout, elsewhere, sha } = unfetched();
    const loop = await commented(checkout, sha, [
      comment(1, 'Please also handle a null input.', '2099-12-14T12:00:00Z'),
    ]);
    const failed = /^tf: pull request #95: /m;
    await until(() => loop.starts().length > 0 || failed.test(loop.output()));
    expect(loop.starts()).toEqual([]);
    git(elsewhere, 'push', '-q', 'origin', 'HEAD:refs/heads/fix-widget');
    await until(() => loop.starts().length > 0);
  });
});
