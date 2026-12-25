import path from 'node:path';
import { agentTable } from './agent-table.js';
import { branchIssue, worktreesDir } from './agent-worktree.js';

// As the mod names them: `issue #N` for an issue's agent. A pull request's names its worktree, since only its branch is
// known here; the pane matches it to a row by that worktree, as the mod matches `pr #N`'s.
const nameOf = (worktree: string, kind: 'agent' | 'pr') => {
  const issue = branchIssue(worktree);
  return kind === 'agent' && issue ? `issue #${issue}` : `pr ${worktree}`;
};

// The session's subagents at work, in the shape of the mod's agent list (#2144). The mod keeps a subagent's pid in its
// state file while it runs (#906), so the review site's pane marks rows from the same agents the mod's pane does.
// Only the agents of `session`, the one that runs tf, count, as only they are in its list. The mod lists an agent from
// its ask on (#1334), and marks the ask as `starting` until the subagent works (#2283).
export const liveAgents = async (cwd: string, session: number) => {
  const [rows, dir] = await Promise.all([agentTable(cwd).then(({ rows: read }) => read()), worktreesDir(cwd)]);
  return rows
    .filter(row => (row.state === 'working' && row.pid === session) || row.starting === session)
    .map(({ worktree, kind }) => ({ description: nameOf(worktree, kind), cwd: path.join(dir, worktree) }))
    .sort((a, b) => a.description.localeCompare(b.description));
};
