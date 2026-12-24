import { rm } from 'node:fs/promises';
import path from 'node:path';
import { hungMs, idle, issueBranch, SCHEDULED_BRANCH_PREFIX } from './agent-worktree.js';
import { loadConfig } from './config.js';
import { clearStaleRefLocks, pastRefLocks } from './ref-locks.js';
import { inside, processIn, workingAgent } from './worktree-processes.js';
import { runFile } from './run-file.js';

// An agent may be at work in the worktree looked at, and a plain git status takes the index lock its commit needs.
const run = async (cwd: string, args: string[]) =>
  (await runFile('git', ['--no-optional-locks', ...args], { cwd, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } })).stdout.trim();
const git = (cwd: string, ...args: string[]) => pastRefLocks(args, () => run(cwd, args));

const failure = (error: unknown) => ((error as { stderr?: string }).stderr?.trim() || (error instanceof Error ? error.message : String(error))).split('\n')[0];

// Marks the process output that follows it, so a reader can tell it from tf's own reasons (#852).
const gitFailed = (error: unknown) => `git failed: ${failure(error)}`;

interface Worktree {
  path: string;
  branch?: string;
  // Its `.git` is gone, so git commands in it reach the main checkout instead (#1422).
  prunable?: boolean;
}

// The main checkout is always listed first.
export const worktrees = async (cwd: string): Promise<Worktree[]> =>
  (await git(cwd, 'worktree', 'list', '--porcelain')).split('\n\n').map(block => {
    const lines = block.split('\n');
    const worktree = lines.find(line => line.startsWith('worktree '))!.slice('worktree '.length);
    const branch = lines.find(line => line.startsWith('branch refs/heads/'))?.slice('branch refs/heads/'.length);
    return { path: worktree, branch, prunable: lines.some(line => line.startsWith('prunable')) };
  });

const processReason = (dir: string) =>
  processIn(dir).then(
    pid => (pid === undefined ? undefined : `a process is running in it (pid ${pid})`),
    error => `process check failed: ${failure(error)}`,
  );

// The checks only read, so they run together: one git process after another adds up on a busy machine (#3396). The look
// for processes ends before tf runs git in the worktree, or it would find that git.
const reasonToKeep = async (main: string, { path: dir, branch, prunable }: Worktree & { branch: string }) => {
  const [unpushed, running, agent] = await Promise.all([
    git(main, 'rev-list', '--count', `refs/heads/${branch}`, '--not', '--remotes'),
    processReason(dir),
    workingAgent(dir),
  ]);
  const [changes, quiet] = await Promise.all([
    prunable ? '' : git(dir, 'status', '--porcelain'),
    // A Claude Code subagent runs in its parent's process, so between commands only its changes show it is there (#687).
    prunable || idle(dir),
  ]);
  if (changes) {
    return 'uncommitted changes';
  }
  if (unpushed !== '0') {
    return 'unpushed commits';
  }
  if (running) {
    return running;
  }
  if (agent) {
    return `its agent is working (${agent})`;
  }
  if (!quiet) {
    return `it changed in the last ${Math.round(hungMs() / 60_000)} min, so an agent may still be working in it`;
  }
};

const succeeds = (cwd: string, ...args: string[]) =>
  git(cwd, ...args).then(
    () => true,
    () => false,
  );

export interface ClosedPullRequest {
  number: number;
  merged: boolean;
}

// The newest pull request per branch, from the 100 most recently updated; older ones fall back to git.
export interface RecentPullRequest {
  number: number;
  head: { ref: string };
  closed_at: string | null;
  merged_at: string | null;
}

export const closedBranches = (recent: RecentPullRequest[]) => {
  const seen = new Set<string>();
  const closed = new Map<string, ClosedPullRequest>();
  for (const pr of recent) {
    if (seen.has(pr.head.ref)) {
      continue;
    }
    seen.add(pr.head.ref);
    if (pr.closed_at !== null) {
      closed.set(pr.head.ref, { number: pr.number, merged: pr.merged_at !== null });
    }
  }
  return closed;
};

// Why a worktree may go: its newest pull request closed, or its pushed branch is already in main.
// A branch never pushed is someone's new work, even when it still points at main.
const done = async (main: string, branch: string, pr: ClosedPullRequest | undefined) => {
  if (pr) {
    return { label: `#${pr.number} ${pr.merged ? 'merged' : 'closed'}`, merged: pr.merged };
  }
  const inMain = (ref: string) => succeeds(main, 'merge-base', '--is-ancestor', ref, 'refs/remotes/origin/main');
  // A fresh local branch is always in main, so origin's must be too: someone else may have pushed to it (#2010).
  // With no branch on origin, git fails the second check.
  const landed = await Promise.all([inMain(`refs/heads/${branch}`), inMain(`refs/remotes/origin/${branch}`)]);
  if (landed.every(Boolean)) {
    return { label: `${branch} merged into main`, merged: true };
  }
};

const remove = async (main: string, worktree: Worktree & { branch: string }, merged: boolean) => {
  const name = path.relative(main, worktree.path);
  const reason = await reasonToKeep(main, worktree);
  if (reason) {
    return `kept ${name}: ${reason}`;
  }
  try {
    if (worktree.prunable) {
      // A removal cut short, as by a loop restart, leaves the directory without its `.git`; `git worktree remove` refuses that (#1422).
      await rm(worktree.path, { recursive: true, force: true });
      await git(main, 'worktree', 'prune');
    } else {
      await git(main, 'worktree', 'remove', worktree.path);
    }
  } catch (error) {
    return `kept ${name}: ${gitFailed(error)}`;
  }
  try {
    // reasonToKeep has checked that every commit is on the remote, so a closed branch can go unmerged.
    await git(main, 'branch', merged ? '-d' : '-D', worktree.branch);
  } catch (error) {
    return `removed ${name}, kept branch ${worktree.branch}: ${gitFailed(error)}`;
  }
  return `removed ${name} and branch ${worktree.branch}`;
};

// A subagent's issue-<N>-<suffix> goes with its parent's pull request, since it never has one of its own (#1654).
const SUBAGENT_BRANCH = /^issue-(?<issue>\d+)-./;
const parentBranch = (branch: string) => {
  const issue = SUBAGENT_BRANCH.exec(branch)?.groups?.issue;
  return issue ? issueBranch(Number(issue)) : undefined;
};

// One git write on the repository at a time: tf's sweeps, pulls and worktrees.
let queue: Promise<unknown> = Promise.resolve();
export const serially = <T>(task: () => Promise<T>): Promise<T> => {
  const next = queue.then(task, task);
  queue = next.catch(() => null);
  return next;
};

// `closed` maps a branch to its newest pull request, when that one is closed. Branches with an open one are absent.
// `fetched` says the pull just before fetched origin, so the sweep needn't.
export const sweepWorktrees = (cwd: string, closed: Map<string, ClosedPullRequest>, fetched: boolean): Promise<string[]> =>
  serially(async () => {
    const [main, ...all] = await worktrees(cwd);
    const root = path.join(main!.path, '.worktrees');
    // A scheduled agent's worktree holds the state file that dates its last run, so it stays between runs.
    const rest = all.filter(({ branch, path: dir }) => branch && inside(root, dir) && !branch.startsWith(SCHEDULED_BRANCH_PREFIX));
    await clearStaleRefLocks(main!.path);
    if (rest.length === 0) {
      return [];
    }
    // Brings in merges, so `git branch -d` sees a branch as merged into its upstream.
    if (!fetched) {
      await git(main!.path, 'fetch', 'origin').catch(() => undefined);
    }
    const lines: string[] = [];
    for (const worktree of rest) {
      const branch = worktree.branch!;
      const parent = parentBranch(branch);
      const why = await done(main!.path, branch, closed.get(branch) ?? (parent ? closed.get(parent) : undefined));
      // Merged into its parent's branch, not main, so `git branch -d` would refuse it; reasonToKeep has checked it is pushed.
      if (why) {
        lines.push(`${why.label}: ${await remove(main!.path, { ...worktree, branch }, why.merged && !parent)}`);
      }
    }
    return lines;
  });

// A build's first line is its banner, like `$ wireit`; the error line says why it failed (#829).
const buildFailure = (error: unknown) => {
  const { stdout = '', stderr = '' } = error as { stdout?: string; stderr?: string };
  const lines = (text: string) =>
    text
      .split('\n')
      .map(line => line.trim())
      .filter(Boolean);
  return [...lines(stderr), ...lines(stdout)].find(line => /\berror\b/i.test(line)) ?? lines(stderr).at(-1) ?? lines(stdout).at(-1) ?? failure(error);
};

let building = 0;
// True while after_pull runs or waits to: its build changes tf's code a package at a time (#1174).
export const afterPullRunning = () => building > 0;

// Builds queue apart from git writes, so a train tick's fetches don't wait minutes on one (#2261).
let builds: Promise<unknown> = Promise.resolve();
const oneBuildAtATime = <T>(task: () => Promise<T>): Promise<T> => {
  const next = builds.then(task, task);
  builds = next.catch(() => null);
  return next;
};

const afterPull = async (cwd: string): Promise<{ line: string; built: boolean } | undefined> => {
  const command = (await loadConfig(cwd).catch(() => undefined))?.after_pull;
  if (!command) {
    return undefined;
  }
  building += 1;
  try {
    await oneBuildAtATime(async () => runFile('sh', ['-c', command], { cwd: await git(cwd, 'rev-parse', '--show-toplevel') }));
  } catch (error) {
    return { line: `after_pull failed: ${buildFailure(error)}`, built: false };
  } finally {
    building -= 1;
  }
  return { line: `ran after_pull: ${command}`, built: true };
};

// Fast-forwards the checkout tf runs from. `lines` are the ones to show, none when main was already current.
// `built` says after_pull ran and finished, so tf's code on disk is whole again (#464). `fetched` says origin was.
export const pullMain = async (cwd: string): Promise<{ lines: string[]; built: boolean; fetched: boolean }> => {
  const { lines, pulled, fetched = false } = await fastForwardMain(cwd);
  if (!pulled) {
    return { lines, built: false, fetched };
  }
  const ran = await afterPull(cwd);
  return ran ? { lines: [pulled, ran.line], built: ran.built, fetched } : { lines: [pulled], built: false, fetched };
};

// Only the git part of a pull holds the queue; after_pull runs once it is done (#2261).
const fastForwardMain = (cwd: string): Promise<{ lines: string[]; pulled?: string; fetched?: boolean }> =>
  serially(async () => {
    const branch = await git(cwd, 'rev-parse', '--abbrev-ref', 'HEAD');
    if (branch !== 'main') {
      return { lines: [`did not pull main: the checkout is on ${branch}`] };
    }
    const before = await git(cwd, 'rev-parse', 'HEAD');
    const tracking = (await git(cwd, 'config', '--get-regexp', String.raw`^branch\.main\.(merge|remote)$`).catch(() => '')).split('\n');
    if (tracking.every(line => !line.startsWith('branch.main.merge '))) {
      return { lines: ['did not pull main: There is no tracking information for main'] };
    }
    let fetched = false;
    // A local edit doesn't block the pull: git refuses only when the incoming commits touch an edited file (#1742).
    // Merges the upstream ref, not FETCH_HEAD, which overlapping fetches can fill with several heads (#732).
    try {
      await clearStaleRefLocks(cwd);
      await git(cwd, 'fetch', '--quiet', '--no-write-fetch-head');
      fetched = tracking.includes('branch.main.remote origin');
      await git(cwd, 'merge', '--ff-only', '--quiet', '@{upstream}');
    } catch (error) {
      return { lines: [`did not pull main: ${failure(error)}`], fetched };
    }
    if ((await git(cwd, 'rev-parse', 'HEAD')) === before) {
      return { lines: [], fetched };
    }
    return { lines: [], pulled: `pulled main to ${await git(cwd, 'rev-parse', '--short', 'HEAD')}`, fetched };
  });

// tf pulls main within a minute or two of a merge, so main still behind origin/main past this means the pull failed.
const PULL_GRACE_MS = 5 * 60_000;

// The commits main lacks from origin/main, once the oldest landed long enough ago that tf should have pulled it (#706).
export const behindOrigin = async (cwd: string, now = Date.now()) => {
  const missing = (await git(cwd, 'log', '--format=%ct', 'main..origin/main').catch(() => '')).split('\n').filter(Boolean);
  const oldest = Math.min(...missing.map(Number)) * 1000;
  return missing.length > 0 && now - oldest > PULL_GRACE_MS ? missing.length : undefined;
};
