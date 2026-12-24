import { type ConflictReactions, conflictPass } from './conflicts.js';
import { entity, listen } from './entity.js';
import { onMergeStates } from './merge-states.js';
import { storedRecentPullRequests, storeEvents, storeSynced } from './store-events.js';
import { closedBranches, pullMain, sweepWorktrees } from './worktrees.js';

export interface ClosedReactions {
  onNotice: (text: string) => void;
  // after_pull rebuilt the checkout tf runs from.
  onBuilt: () => void;
}

// Each pass reads the recent pull requests and reacts to what they say now, so a merge made while tf was down counts too.
const closedPullRequests = (cwd: string, { onNotice, onBuilt }: ClosedReactions) => {
  // Screen-only: a line is shown when it first appears, not again while later passes repeat it.
  let shown = new Set<string>();
  // Screen-only: what the last build said, when it failed.
  let failedBuild: string | undefined;
  return entity(async () => {
    // A branch's old closed pull request can be stored before its open one, so nothing is swept until all are (#3396).
    const recent = (await storeSynced(cwd)) ? await storedRecentPullRequests(cwd) : undefined;
    const pulled = await pullMain(cwd);
    // A pull with nothing new prints nothing, so after a failed one it says main pulled again, which clears the pane's label (#1826).
    // The label had taken the place of a failed build's error, so that is said again.
    if (pulled.lines.length === 0 && [...shown].some(line => line.startsWith('did not pull main: '))) {
      pulled.lines.push('pulled main: already up to date', ...(failedBuild ? [failedBuild] : []));
    }
    const notify = (fresh: string[]) => {
      for (const line of fresh) {
        if (!shown.has(line)) {
          onNotice(line);
        }
      }
    };
    // Main moved, so what its build said is news even in the last one's words: the pane dropped those at this pull.
    if (pulled.lines.some(line => line.startsWith('pulled main to '))) {
      shown = new Set([...shown].filter(line => !pulled.lines.includes(line)));
      failedBuild = pulled.lines.find(line => line.startsWith('after_pull failed: '));
    }
    // Shown before the sweep: tf may exit on its new code as soon as after_pull ends (#1174).
    notify(pulled.lines);
    const lines = [...pulled.lines, ...(recent ? await sweepWorktrees(cwd, closedBranches(recent), pulled.fetched) : [])];
    notify(lines.slice(pulled.lines.length));
    shown = new Set(lines);
    if (pulled.built) {
      onBuilt();
    }
  });
};

// Each pass reruns when an input it reads changes, and once at start to catch what changed while tf was down.
// No list read shows a pull request becoming conflicted (GitHub computes it after main moves), so its event does.
export const pullRequestEvents = async (
  cwd: string,
  onError: (error: unknown) => void,
  conflicts: ConflictReactions | undefined,
  closed: ClosedReactions,
  // Runs the machine of the pull request an event names at once; with no number, every open one's.
  onPullRequest: (number?: number) => void,
) => {
  const run = (pass: () => Promise<void>) => () => void pass().catch(onError);
  const closedPass = run(closedPullRequests(cwd, closed));
  const conflictsPass = conflicts ? run(entity(conflictPass(cwd, conflicts))) : undefined;
  const events = storeEvents(cwd);
  return {
    // Main's inputs changed.
    pull: closedPass,
    start: () => {
      closedPass();
      void events.replayed().then(closedPass).catch(onError);
      const machine = ({ data }: { data: { number: number } }) => onPullRequest(data.number);
      events.on('pull_request.opened', machine);
      events.on('pull_request.edited', machine);
      events.on('pull_request.closed', machine);
      events.on('issue_comment.created', ({ data }) => onPullRequest(data.issue));
      // Every open pull request's machine reads the merge states, so a change runs them all once dirsql has it.
      onMergeStates(cwd, () => onPullRequest());
      listen(cwd, { tables: ['pull_requests', 'main'] }, closedPass);
      if (conflictsPass) {
        conflictsPass();
        listen(cwd, { tables: ['pull_requests', 'merge_states', 'main'] }, conflictsPass);
      }
    },
  };
};
