import type { EngineInterface } from 'claude-code';

import type { Issue } from '../types';

import { markRefused, markWorking } from './state-file';
import { clearBusy, markBusy } from './busy';
import { run } from './home';
import { session } from './pane';
import { exited, FAILED, REFUSED_TOAST, spawnDenied, thrown } from './failure';
import { startable, workingOn } from './issue';
import { askLoop } from './pane-read';
import { refusal } from './session';
import { issueBranch, issueWorktree } from './worktree';
import { workerType } from './worker';

// The issue agents the mod starts as subagents of this session. Each gets tf's own task and the claim label, so tf adopts
// it and delivers its commits: the agent never reaches GitHub itself (#1131).

// A new agent there would mark the state file working and hold back what tf is about to deliver (#1184).
async function undelivered($: EngineInterface, dir: string) {
  const { exitCode, stdout } = await run($, ['git', 'rev-list', '--count', 'HEAD', '--not', '--remotes=origin'], { cwd: dir });
  return exitCode === 0 && Number(stdout.trim()) > 0;
}

// The issue's worktree, made from origin/main unless one is left; a reason when the agent can't have it.
async function worktree($: EngineInterface, top: string, dir: string, issue: number) {
  if (await $.fs.exists(dir)) {
    return (await undelivered($, dir)) ? 'unpushed commits' : undefined;
  }
  await run($, ['git', 'fetch', '-q', 'origin', 'main'], { cwd: top });
  const argv = ['git', 'worktree', 'add', '-q', dir, '-b', issueBranch(issue), 'origin/main'];
  const added = await run($, argv, { cwd: top });
  return added.exitCode === 0 ? undefined : `git ${FAILED[exited($, argv, added)]}`;
}

// The checkout's folder, or nothing, with a toast, when no agent can start on the issue. Read at once: a press waits on it.
async function checkoutFor($: EngineInterface, cwd: string, issue: number) {
  const [refused, agents, top] = await Promise.all([refusal($, cwd, 'agent'), $.agent.list(), run($, ['git', 'rev-parse', '--show-toplevel'], { cwd })]);
  if (refused) {
    $.ui.toast(`tf: no agent on #${issue}: ${FAILED[refused]}`);
    return;
  }
  if (agents.some(workingOn(issue))) {
    $.ui.toast(`tf: agent already on #${issue}`);
    return;
  }
  return top.stdout.trim();
}

// A worktree left by an earlier start with no agent in it gets the new agent (#941). The task and the worker type don't
// depend on the worktree, so they load alongside it.
async function spawnAgent($: EngineInterface, cwd: string, issue: number) {
  const top = await checkoutFor($, cwd, issue);
  if (top === undefined) {
    return;
  }
  const dir = issueWorktree(top, issue);
  const asked = `/prompt?kind=issue&number=${issue}`;
  const [refused, task, worker] = await Promise.all([worktree($, top, dir, issue), askLoop($, top, 'GET', asked), workerType($)]);
  if (refused !== undefined) {
    $.ui.toast(`tf: no agent on #${issue}: ${refused}`);
    return;
  }
  const prompt = task?.status === 200 ? task.body.prompt : undefined;
  if (typeof prompt !== 'string' || !prompt) {
    $.ui.toast(
      `tf: no agent on #${issue}: ${FAILED[exited($, ['GET', asked], { exitCode: task?.status ?? 0, stderr: String(task?.body.error ?? 'no loop answers') })]}`,
    );
    return;
  }
  const description = `issue #${issue}`;
  const stateFile = `${dir}/.state/agent/agent.json`;
  if (worker.error !== undefined) {
    await markRefused($, stateFile, 'unregistered', worker.error);
    $.ui.toast(`tf: no agent on #${issue}: ${FAILED.unregistered}`, REFUSED_TOAST);
    return;
  }
  const { deny, agentId } = await $.agent.spawn({ prompt, description, subagentType: worker.agent, cwd: dir });
  if (deny) {
    const kind = spawnDenied($, description, deny);
    await markRefused($, stateFile, kind, deny);
    $.ui.toast(`tf: no agent on #${issue}: ${FAILED[kind]}`, REFUSED_TOAST);
    return;
  }
  // A state file left complete by an earlier agent would have tf deliver this one's first commit as finished (#1169).
  if (agentId && (await $.fs.exists(stateFile))) {
    await markWorking($, stateFile, agentId);
  }
  const claimAt = `/claim?number=${issue}&started=true`;
  const claimed = await askLoop($, top, 'POST', claimAt);
  const unclaimed =
    claimed?.status === 200
      ? undefined
      : exited($, ['POST', claimAt], { exitCode: claimed?.status ?? 0, stderr: String(claimed?.body.error ?? 'no loop answers') });
  $.ui.toast(unclaimed ? `tf: agent on #${issue}, but couldn't claim it: ${FAILED[unclaimed]}` : `tf: agent on #${issue}`);
}

export async function startAgent($: EngineInterface, cwd: string, issue: number) {
  markBusy($, `#${issue}`);
  try {
    await spawnAgent($, cwd, issue).catch((error: unknown) => $.ui.toast(`tf: no agent on #${issue}: git ${FAILED[thrown($, ['git'], error)]}`));
  } finally {
    clearBusy($, `#${issue}`);
  }
}

// The list as an issue row's a saw it: whether that issue can take an agent is checked on the session's hooks.
export interface RowAsk {
  repo: string | undefined;
  issues: Issue[];
  pullRequests: number[];
}

const asked = new Map<number, RowAsk | undefined>();
let wake: (() => void) | undefined;

// Starts an agent on the session's own hooks, from a key or a press. A key's hook that runs past its 50 ms has its key
// go on, and Claude Code cuts off the work it started: no agent and no toast (#2041, #2092).
export function askStart(issue: number, row?: RowAsk) {
  asked.set(issue, row);
  wake?.();
}

const nextAsk = () =>
  new Promise<void>(resolve => {
    wake = resolve;
    if (asked.size > 0) {
      resolve();
    }
  });

async function startAsked($: EngineInterface, cwd: string, issue: number, row: RowAsk | undefined) {
  if (row && !(row.repo && startable(row.issues, issue, await $.agent.list()))) {
    if (row.pullRequests.length > 0) {
      $.ui.toast(`tf: no agent: a pull request closes #${issue}`);
    }
    return;
  }
  await startAgent($, cwd, issue);
}

// Run from session.start for the session's life, so each start runs on its hooks rather than the asker's.
export async function serveStarts($: EngineInterface, cwd: string) {
  await nextAsk();
  for (const [issue, row] of asked) {
    asked.delete(issue);
    // The a key and the start agent button can both see one press.
    if (!session.busy.has(`#${issue}`)) {
      void startAsked($, cwd, issue, row).catch(() => undefined);
    }
  }
  void serveStarts($, cwd);
}
