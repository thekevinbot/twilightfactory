/**
 * A new comment on a pull request starts an agent on it, so review left on a pull request gets acted on without anyone
 * asking (#2377). The spec reads from `tf run`'s output which agents tf asks its mod to start.
 */
import { execFileSync } from 'node:child_process';
import { expect, test, vi } from 'vitest';
import { wiremockRequests } from '../../../utils/wiremock.ts';
import { gitRepo } from '../../../utils/repos.ts';
import { runTf } from '../../../utils/tf.ts';

// `fix-widget` on origin, one commit past main, as a fetch would leave it: tf makes the pull request's worktree on it.
const fetchedBranch = (cwd: string) => {
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=tf', '-c', 'user.email=tf@example.com', ...args], { cwd, encoding: 'utf8' }).trim();
  git('update-ref', 'refs/remotes/origin/fix-widget', git('commit-tree', 'origin/main^{tree}', '-p', 'origin/main', '-m', 'fix-widget'));
};

const EVERY = { TF_WATCH_MS: '500', TF_REFRESH_MS: '500', TF_POLL_MS: '500' };

/**
 * Pull request #95 from `fix-widget` has a comment from Kevin newer than its head commit, and tf has not acted on it
 * since. tf starts the pull request's agent in the branch's worktree, with a task that carries the comment.
 */
test('A new comment on a pull request starts an agent on it', async () => {
  const { log } = await wiremockRequests();
  const cwd = await gitRepo();
  fetchedBranch(cwd);
  const { requests, tf } = await runTf({ fixture: 'agent-starts/commented-pr', log, cwd, env: { ...EVERY, GH_TOKEN: 'gho_pr_comment' } });
  const started = () => requests().filter(({ kind }) => kind !== 'stop');
  await vi.waitFor(() => expect([...new Set(started().map(({ name }) => name))]).toEqual(['pr #95']), { timeout: 20_000, interval: 200 });
  expect(started()[0]?.dir).toBe(`${cwd}/.worktrees/fix-widget`);
  expect(tf('prompt', 'pr', '95')).toContain('Please also handle a null input.');
}, 60_000);
