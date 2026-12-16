import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type * as gh from 'twilight-gh';
import { processAlive } from './agent-requests.js';
import { agentWorktree } from './agent-worktree.js';
import { PULL_REQUEST_STATE_FILE } from './implementors/pull-request.js';

// A failed train's culprit's agent, named as the mod names it, and how it is doing (#2870).
export interface SystemAgent {
  name: string;
  status: 'not started' | 'working' | 'pushing a fix' | 'answered';
}

// From the agent machine's state file in the pull request's worktree. Its push moves the head off the split, which
// then leaves the tab (#2867).
// No machine runs when the mod starts or ends an agent, so the loop reruns the system stream on the store's agents
// table (loop-core.ts).
const agentStatus = async (cwd: string, branch: string): Promise<SystemAgent['status']> => {
  const file = path.join(await agentWorktree(cwd, branch), PULL_REQUEST_STATE_FILE);
  const state = await readFile(file, 'utf8').then(
    text => JSON.parse(text) as { state?: string; pid?: number; finished?: boolean },
    () => undefined,
  );
  if (state?.state === 'working' && processAlive(state.pid)) {
    return 'working';
  }
  if (state?.state === 'complete') {
    return state.finished ? 'answered' : 'pushing a fix';
  }
  return 'not started';
};

// Only a split of one pull request names its culprit's agent.
const culpritAgent = async (cwd: string, members: number[], pulls: gh.OpenPull[]): Promise<SystemAgent | undefined> => {
  const [only, ...others] = members;
  const pull = only !== undefined && others.length === 0 ? pulls.find(({ number }) => number === only) : undefined;
  return pull && { name: `pr #${only}`, status: await agentStatus(cwd, pull.head) };
};

// Only a failed train's card names an agent.
export const laneAgent = async (failed: boolean, ...args: Parameters<typeof culpritAgent>): Promise<{ agent?: SystemAgent }> => {
  const agent = failed ? await culpritAgent(...args) : undefined;
  return agent ? { agent } : {};
};
