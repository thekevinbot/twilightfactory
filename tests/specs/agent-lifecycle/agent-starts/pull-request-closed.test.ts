/**
 * Closing a pull request stops the agent working on it, since a closed pull request has no more work (#1836, #2377).
 * tf learns of the close from its local store of pull requests, not from a GitHub read on each tick (#3388).
 * The spec reads from `tf run`'s output which agents tf asks its mod to start and stop.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, vi } from 'vitest';
import { wiremockEnv, wiremockRequests } from '../../../utils/wiremock.ts';
import { gitRepo } from '../../../utils/repos.ts';
import { runTf } from '../../../utils/tf.ts';

// `fix-widget` on origin, one commit past main, as a fetch would leave it: tf makes the pull request's worktree on it.
const fetchedBranch = (cwd: string) => {
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=tf', '-c', 'user.email=tf@example.com', ...args], { cwd, encoding: 'utf8' }).trim();
  git('update-ref', 'refs/remotes/origin/fix-widget', git('commit-tree', 'origin/main^{tree}', '-p', 'origin/main', '-m', 'fix-widget'));
};

const EVERY = { TF_WATCH_MS: '500', TF_REFRESH_MS: '500', TF_POLL_MS: '500' };

// tf's store copy of pull request #95, closed, as its loop writes it from GitHub's poll (#2694).
const storeClosed = (cwd: string) => {
  const dir = path.join(cwd, '.twilightfactory', 'pull-requests');
  mkdirSync(dir, { recursive: true });
  const record = {
    number: 95,
    title: 'Fix the widget',
    body: 'The widget no longer breaks on empty input.',
    url: 'https://github.com/thekevinscott/twilightfactory/pull/95',
    author: 'thekevinbot',
    head: 'fix-widget',
    base: 'main',
    headSha: 'sha95',
    state: 'closed',
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-03T00:00:00Z',
    mergedAt: null,
    mergeCommit: null,
    fixes: [],
    comments: [],
  };
  writeFileSync(path.join(dir, '95.json'), `${JSON.stringify(record, null, 2)}\n`);
};

/**
 * Kevin's new comment on pull request #95 starts its agent. Then GitHub reports #95 closed and tf's store records it,
 * and tf stops that agent.
 */
test.skip('Closing a pull request stops the agent working on it', async () => {
  const { log } = await wiremockRequests();
  const cwd = await gitRepo();
  fetchedBranch(cwd);
  const { requests } = await runTf({ fixture: 'agent-starts/commented-pr', log, cwd, env: { ...EVERY, GH_TOKEN: 'gho_pr_closed' } });
  const started = () => requests().filter(({ kind }) => kind !== 'stop');
  await vi.waitFor(() => expect([...new Set(started().map(({ name }) => name))]).toEqual(['pr #95']), { timeout: 20_000, interval: 200 });
  wiremockEnv('agent-starts/closed-pr', log);
  storeClosed(cwd);
  await vi.waitFor(() => expect(requests()).toContainEqual({ kind: 'stop', name: 'pr #95' }), { timeout: 20_000, interval: 200 });
  const own = requests().filter(({ name }) => name === 'pr #95');
  expect(own.at(-1)?.kind).toBe('stop');
}, 60_000);
