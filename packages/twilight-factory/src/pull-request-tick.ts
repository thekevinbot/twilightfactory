import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { type PullRequestInput, pullRequestState } from 'twilight-pull-request-machine';
import { type AgentRequests, requestAgent } from './agent-requests.js';
import { agentWorktree } from './agent-worktree.js';
import { decided } from './machine-states.js';
import type { StoredMergeStates } from './merge-states.js';
import { watchEnd } from './agent-end-watches.js';
import type { Action, GitHub } from './implementors/action.js';
import { agentStep, otherAgentRunning, targetLastChange } from './implementors/agent.js';
import { ISSUE_STATE_FILE } from './implementors/issue.js';
import {
  PULL_REQUEST_STATE_FILE,
  type PullRequestRef,
  pullRequestAgentWorking,
  pullRequestImplementor,
  pullRequestAgent,
} from './implementors/pull-request.js';
import type { Config } from './config.js';
import { isFeeder, isTrain } from './train-refs.js';
import { baseDate, type PullRequestFacts } from './pull-request-facts.js';
import { knownComments, latest, newComments } from './pull-request-comments.js';
import { culpritRun, type TrainView } from './pull-request-train.js';

export interface OpenPullRequest extends PullRequestRef {
  url: string;
  base: string;
  headSha: string;
  autoMerge: boolean;
  labels: string[];
}

export interface Comment {
  body: string;
  createdAt: string;
  id?: number;
}

export interface PullRequestTick {
  github: GitHub;
  repo: string;
  cwd: string;
  requests: AgentRequests;
  // Runs the pull request's machine again once its agent's state file says complete, so delivery skips the wait (#1186).
  onAgentEnd: (number: number) => void;
  // Hears that the pull request's agent end is watched, so a spec can end its agent knowing tf will see it (#3681).
  onEndWatched?: (number: number) => void;
  // Each pull request's commit dates, kept between ticks (#1402).
  facts: PullRequestFacts;
  config: () => Promise<Config>;
  // Each read once for all the pull requests looked at together. The train's view takes a fetch from origin and a dozen
  // git reads.
  open: () => Promise<Map<number, OpenPullRequest>>;
  mergeStates: () => Promise<StoredMergeStates | undefined>;
  trainView: () => Promise<TrainView>;
}

// Read in the machine's order and only as far as it looks, which spares GitHub's rate limit.
const pullRequestInput = async (tick: PullRequestTick, pr: OpenPullRequest): Promise<PullRequestInput> => {
  const { cwd } = tick;
  // A draft counts as auto-merge off, so SET_TO_AUTOMERGE marks it ready (#1233).
  const autoMerge = pr.autoMerge && !pr.draft;
  const issueAgentWorking = await otherAgentRunning(cwd, pr.head, ISSUE_STATE_FILE);
  const view = await tick.trainView();
  const feeder = view.train && isFeeder(pr);
  const none = { autoMerge, conflicted: false, newComments: false, culprit: false, stuck: false, issueAgentWorking, feeder };
  if (view.train && isTrain(pr)) {
    return { ...none, agentWorking: false, train: true };
  }
  if (await pullRequestAgentWorking(cwd, pr.head)) {
    return { ...none, agentWorking: true };
  }
  // From tf's copy, which gh's poll keeps (#3400). Before its first poll none counts as conflicting or blocked; the copy
  // filling runs every machine again.
  const states = await tick.mergeStates();
  if (states?.conflicting.has(pr.number)) {
    return { ...none, agentWorking: false, conflicted: true };
  }
  if (await newComments(tick, pr)) {
    return { ...none, agentWorking: false, newComments: true };
  }
  if (await culpritRun(tick, pr, view)) {
    return { ...none, agentWorking: false, culprit: true };
  }
  return { ...none, agentWorking: false, stuck: autoMerge && states?.stuck.has(pr.number) === true };
};

// A finished agent's merge can fail, as when a hook refused its commit, while main stands still for hours. So while the
// PR conflicts, the backoff ending after its agent finished with nothing counts as a change too, doubling with each try
// so a PR that can't be resolved isn't commented on every half hour (#1865).
const RETRY_MS = 30 * 60 * 1000;
const MAX_RETRY_MS = 8 * 60 * 60 * 1000;

const retryDue = async (cwd: string, pr: OpenPullRequest) => {
  const file = path.join(await agentWorktree(cwd, pr.head), PULL_REQUEST_STATE_FILE);
  const [info, state] = await Promise.all([
    stat(file).catch(() => undefined),
    readFile(file, 'utf8').then(
      text => JSON.parse(text) as { state?: string; tries?: number; finished?: boolean },
      () => undefined,
    ),
  ]);
  if (!info || state?.state !== 'complete' || !state.finished) {
    return;
  }
  const at = info.mtimeMs + Math.min(RETRY_MS * 2 ** Math.max(0, (state.tries ?? 1) - 1), MAX_RETRY_MS);
  return at <= Date.now() ? new Date(at).toISOString() : undefined;
};

// One step of the agent machine with the PR's parameters. While the PR conflicts, its base moving counts as a change,
// or a finished agent that changed nothing never runs again (#850).
const agentOf = (tick: PullRequestTick, pr: OpenPullRequest, { conflicted: conflicting, culprit }: PullRequestInput): Action => {
  const { github, repo, cwd, requests } = tick;
  return async () => {
    const all = await knownComments(tick, pr.number);
    // A culprit verdict asks for a run, though no comment came (#1805).
    const named = culprit ? (await culpritRun(tick, pr, await tick.trainView()))?.updatedAt : undefined;
    const changes = [
      targetLastChange(all),
      conflicting ? await baseDate(cwd, pr.base) : undefined,
      conflicting ? await retryDue(cwd, pr) : undefined,
      named,
    ].filter(at => at !== undefined);
    const launch = requestAgent(requests, { kind: 'pr', number: pr.number }, cwd);
    const target = pullRequestAgent({ github, repo, cwd, pr, launch });
    await agentStep(target, { lastChange: latest(changes) });
  };
};

export const tickPullRequest = async (tick: PullRequestTick, pr: OpenPullRequest) => {
  const { github, repo, cwd } = tick;
  const input = await pullRequestInput(tick, pr);
  const state = pullRequestState(input);
  decided('pull-request', pr.number, state, input);
  await pullRequestImplementor({ github, repo, pr, agent: agentOf(tick, pr, input) })[state]();
  await watchEnd(cwd, tick.onAgentEnd, pr);
  tick.onEndWatched?.(pr.number);
};
