import type * as gh from 'twilight-gh';
import type { AgentRequests } from './agent-requests.js';
import type { ClosedReactions } from './pull-request-events.js';
import type { Verification } from './token.js';

// tf's loop with no screen of its own: the machines, what reruns them and the pull request passes. A host draws what it reports; `tf run` prints it (loop-core.ts).
export interface Screen {
  // Nothing once signed in.
  signIn: (verification: Verification | undefined) => void;
  state: (text: string, running?: gh.Kind) => void;
  warn: (warning: string | undefined) => void;
  notify: (text: string) => void;
}
export interface Agents {
  tend: (token: string, repo: string) => Promise<void>;
}
export interface Host {
  cwd: string;
  screen: Screen;
  agents: Agents;
  // START_AGENT and STOP_AGENT, which the Claude Code mod carries out (#805).
  agentRequests: AgentRequests;
  // Each machine's finished ticks, counted from 1, so a spec can wait on one ending (#2757).
  ticked?: (machine: string, count: number) => void;
  // A train tick did nothing, as the first sync hasn't ended, so a spec doesn't take it for one that looked (#3396).
  trainUnsynced?: () => void;
  // A pull request tick watches its agent's end, so a spec knows ending the agent will be seen (#3681).
  endWatched?: (number: number) => void;
  // The loop's copy of GitHub's releases changed (#3397).
  releasesChanged?: () => void;
}
export interface Reactions {
  closed: ClosedReactions;
  onError: (error: unknown) => void;
}
