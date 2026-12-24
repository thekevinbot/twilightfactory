import { existsSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { gitToplevel } from './github-repo.js';
import { serially, worktrees } from './worktrees.js';
import { pastRefLocks } from './ref-locks.js';
import { runFile } from './run-file.js';

// tf's own reads must not refresh the index, since its mtime counts as the agent's activity.
const run = async (cwd: string, args: string[]) =>
  (await runFile('git', ['--no-optional-locks', ...args], { cwd, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } })).stdout.trim();
const git = (cwd: string, ...args: string[]) => pastRefLocks(args, () => run(cwd, args));

const MINUTE = 60_000;

// An agent whose worktree changed nothing for this long is taken for dead or stuck.
export const hungMs = () => Number(process.env.TF_HUNG_MS) || 20 * MINUTE;

export const worktreesDir = async (cwd: string) => path.join(await gitToplevel(cwd), '.worktrees');

export const agentWorktree = async (cwd: string, branch: string) => path.join(await worktreesDir(cwd), branch);

// Every worktree for issue N, whoever makes it, is .worktrees/issue-<N> on this branch: tf and the mod find the issue's
// agent and pull request by it (#701).
export const issueBranch = (issue: number) => `issue-${issue}`;

// A scheduled agent in agents/<name>/ works on agent-<name> (#1125).
export const SCHEDULED_BRANCH_PREFIX = 'agent-';

export const scheduledBranch = (name: string) => `${SCHEDULED_BRANCH_PREFIX}${name}`;

const BRANCH = /^issue-(?<issue>\d+)$/;

// The issue an issue-<N> branch is for.
export const branchIssue = (branch: string | undefined) => Number(branch?.match(BRANCH)?.groups?.issue) || undefined;

// An issue has an agent while tf's worktree issue-<N> exists, so a restart picks every one of them up again.
export const agentIssues = async (cwd: string) => {
  const found: { issue: number; dir: string }[] = [];
  const all = await worktrees(cwd);
  for (const { path: dir, branch } of all) {
    const issue = branchIssue(branch);
    if (issue && dir === (await agentWorktree(cwd, issueBranch(issue)))) {
      found.push({ issue, dir });
    }
  }
  return found;
};

// Commits on the worktree's branch that origin/<from> lacks; none when git can't tell.
export const commitsAhead = (dir: string, from = 'main') => git(dir, 'rev-list', '--count', `origin/${from}..HEAD`).then(Number, () => 0);

const branchExists = (cwd: string, branch: string) =>
  git(cwd, 'rev-parse', '--verify', '-q', `refs/heads/${branch}`).then(
    () => true,
    () => false,
  );

// From a fresh origin/<from>, or `start`, a commit on it; an offline fetch leaves the last one fetched. True when this call made it.
export const ensureWorktree = async (cwd: string, dir: string, branch: string, from = 'main', start?: string) => {
  if (existsSync(dir)) {
    return false;
  }
  await serially(() => git(cwd, 'fetch', '-q', 'origin', from)).catch(() => undefined);
  // git's lock on .git/config fails rather than waits, so worktrees made at once left a branch with no upstream (#1748).
  return serially(async () => {
    if (existsSync(dir)) {
      return false;
    }
    if (await branchExists(cwd, branch)) {
      await git(cwd, 'worktree', 'add', '-q', dir, branch);
      // A branch left from long ago with nothing on it starts from today's base (#1164).
      if (start === undefined) {
        await git(dir, 'merge', '-q', '--ff-only', `origin/${from}`).catch(() => undefined);
      }
      return true;
    }
    await git(cwd, 'worktree', 'add', '-q', '--no-track', dir, '-B', branch, start ?? `origin/${from}`);
    await underConfigLock(() => git(cwd, 'branch', '-q', `--set-upstream-to=origin/${from}`, branch));
    return true;
  });
};

const LOCKED = /could not lock config file/;

// Another process, such as the mod or an agent's git, can hold .git/config's lock, and git fails rather than waits (#1815).
const underConfigLock = async <T>(write: () => Promise<T>, tries = 50): Promise<T> => {
  try {
    return await write();
  } catch (error) {
    if (tries <= 1 || !LOCKED.test(String((error as { stderr?: string }).stderr))) {
      throw error;
    }
    await sleep(100);
    return underConfigLock(write, tries - 1);
  }
};

// Detached: the agent checks out the branch it works on itself.
export const ensureDetachedWorktree = async (cwd: string, dir: string) => {
  if (existsSync(dir)) {
    return;
  }
  await serially(() => git(cwd, 'fetch', '-q', 'origin', 'main')).catch(() => undefined);
  await serially(() => git(cwd, 'worktree', 'add', '-q', '--detach', dir, 'origin/main'));
};

// For a worktree whose agent is gone: what it left half done goes with it.
export const dropWorktree = async (cwd: string, dir: string, branch: string) => {
  await serially(async () => {
    // The merged-worktree sweep may have removed it first (#2242).
    if (existsSync(dir)) {
      await git(cwd, 'worktree', 'remove', '--force', dir);
    } else {
      await git(cwd, 'worktree', 'prune');
    }
    await git(cwd, 'branch', '-D', branch).catch(() => undefined);
  });
};

const indexOf = async (dir: string) => path.resolve(dir, await git(dir, 'rev-parse', '--git-path', 'index'));

const mtime = (file: string) =>
  stat(file).then(
    ({ mtimeMs }) => mtimeMs,
    () => 0,
  );

// The newest of its last commit, its index (written on add, commit and checkout) and its changed files.
const lastActivity = async (dir: string) => {
  const [committed, index, changed] = await Promise.all([
    git(dir, 'log', '-1', '--format=%ct'),
    indexOf(dir),
    git(dir, 'ls-files', '-m', '-o', '--exclude-standard'),
  ]);
  const files = changed
    .split('\n')
    .filter(Boolean)
    .map(file => path.join(dir, file));
  return Math.max(Number(committed) * 1000, ...(await Promise.all([index, ...files].map(mtime))));
};

export const idle = async (dir: string) => Date.now() - (await lastActivity(dir)) >= hungMs();
