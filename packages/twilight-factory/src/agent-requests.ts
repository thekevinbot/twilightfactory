import { readFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { agentTable } from './agent-table.js';

// START_AGENT's launch (packages/state-machines/agent/README.md). `seen` is the time of the target's latest change.
export type Launch = (dir: string, stateFile: string, seen: string | undefined) => Promise<void>;

export type AgentKind = 'issue' | 'pr';

// A scheduled agent is named by its folder in agents/ (#1125), and may name its model (#1925).
export type AgentTarget = { kind: AgentKind; number: number } | { kind: 'agent'; name: string; model?: string };

// A subagent the Claude Code mod starts in `dir`, named `issue #N`, `pr #N` or `agent <name>`. The mod writes the state
// file. No prompt: a long line is fetched with `tf prompt` (#817).
export type AgentRequest = AgentTarget & {
  dir: string;
  stateFile: string;
  seen?: string;
};

// START_AGENT and STOP_AGENT as requests the Claude Code mod carries out (#805).
export interface AgentRequests {
  start: (request: AgentRequest) => void;
  stop: (name: string) => void;
}

// `tf run` writes them to its journal, which the mod follows (mod/hooks/notices.ts).
export const journalRequests = (write: (line: string) => void): AgentRequests => ({
  start: request => write(`agent: start ${JSON.stringify(request)}\n`),
  stop: name => write(`agent: stop ${JSON.stringify({ name })}\n`),
});

const START_WAIT_MS = 10_000;
const POLL_MS = 100;

const read = (file: string) => readFile(file, 'utf8').catch(() => '');

// An agent can finish between two polls, so complete counts as started too.
const started = (text: string) => {
  try {
    const { state } = JSON.parse(text) as { state?: string };
    return state === 'working' || state === 'complete';
  } catch {
    return false;
  }
};

// Resolves once the mod has written the state file as working, so the next tick can't ask twice. With no Claude Code
// session to answer, it gives up after `waitMs` and the next tick asks again. The agents' table hears the write; the
// clock is for a checkout whose table can't be read.
export const requestAgent =
  (requests: AgentRequests, target: AgentTarget, cwd: string, waitMs = START_WAIT_MS): Launch =>
  async (dir, stateFile, seen) => {
    const before = await read(stateFile);
    const table = await agentTable(cwd).catch(() => undefined);
    const until = Date.now() + waitMs;
    let changed = table?.changed();
    requests.start({ ...target, dir, stateFile, ...(seen === undefined ? {} : { seen }) });
    while (Date.now() < until) {
      const now = await read(stateFile);
      if (now !== before && started(now)) {
        return;
      }
      await Promise.race([sleep(POLL_MS), ...(changed ? [changed] : [])]);
      changed = table?.changed();
    }
  };

// "Agent process alive?": the mod writes its Claude Code session's pid while the subagent the state file names runs
// there, and drops it once that subagent ends or its transcript goes quiet (mod/hooks/agent-requests.ts).
export const processAlive = (pid: number | undefined) => {
  if (pid === undefined) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
};
