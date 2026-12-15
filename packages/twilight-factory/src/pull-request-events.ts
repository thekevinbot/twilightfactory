import type * as gh from 'twilight-gh';
import { type ConflictReactions, conflictPass } from './conflicts.js';
import { entity, listen } from './entity.js';
import { addHead, type PullRequestFacts } from './pull-request-facts.js';
import { onMergeStates } from './merge-states.js';
import { storedRecentPullRequests, storeEvents } from './store-events.js';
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
  return entity(async () => {
    const recent = await storedRecentPullRequests(cwd);
    const pulled = await pullMain(cwd);
    // A pull with nothing new prints nothing, so after a failed one it says main pulled again, which clears the pane's label (#1826).
    if (pulled.lines.length === 0 && [...shown].some(line => line.startsWith('did not pull main: '))) {
      pulled.lines.push('pulled main: already up to date');
    }
    const notify = (fresh: string[]) => {
      for (const line of fresh) {
        if (!shown.has(line)) {
          onNotice(line);
        }
      }
    };
    // Shown before the sweep: tf may exit on its new code as soon as after_pull ends (#1174).
    notify(pulled.lines);
    const lines = [...pulled.lines, ...(await sweepWorktrees(cwd, closedBranches(recent)))];
    notify(lines.slice(pulled.lines.length));
    shown = new Set(lines);
    if (pulled.built) {
      onBuilt();
    }
  });
};

// Each pass reruns when an input it reads changes, and once at start to catch what changed while tf was down.
// No list read shows a pull request becoming conflicted (GitHub computes it after main moves), so GH's event does.
export const pullRequestEvents = async (
  cwd: string,
  onError: (error: unknown) => void,
  conflicts: ConflictReactions | undefined,
  closed: ClosedReactions,
  // Runs the machine of the pull request an event names at once; with no number, every open one's.
  onPullRequest: (number?: number) => void,
  // A new comment on an issue or pull request, which the pull request machine keeps instead of reading again (#1387).
  onComment: (comment: gh.IssueComment) => void = () => undefined,
  // Kept up from the events of each pull request's head; without it nothing listens to them (#1402).
  facts?: PullRequestFacts,
) => {
  const run = (pass: () => Promise<void>) => () => void pass().catch(onError);
  const closedPass = run(closedPullRequests(cwd, closed));
  const conflictsPass = conflicts ? run(entity(conflictPass(cwd, conflicts))) : undefined;
  const events = storeEvents(cwd);
  const stops: (() => void)[] = [];
  return {
    // Main's inputs changed.
    pull: closedPass,
    start: () => {
      closedPass();
      const machine = ({ data }: { data: { number: number } }) => onPullRequest(data.number);
      stops.push(
        events.on('pull_request.opened', machine),
        events.on('pull_request.edited', machine),
        events.on('pull_request.closed', machine),
        events.on('issue_comment.created', ({ data }) => {
          onComment(data);
          onPullRequest(data.issue);
        }),
      );
      // Every open pull request's machine reads the merge states, so a change runs them all once dirsql has it.
      stops.push(onMergeStates(cwd, () => onPullRequest()));
      if (facts) {
        stops.push(events.on('pull_request_head', ({ data }) => addHead(facts, data)));
      }
      stops.push(listen(cwd, { tables: ['pull_requests', 'main'] }, closedPass));
      if (conflictsPass) {
        conflictsPass();
        stops.push(listen(cwd, { tables: ['pull_requests', 'merge_states', 'main'] }, conflictsPass));
      }
    },
    stop: () => {
      for (const stop of stops.splice(0)) {
        stop();
      }
      void events.stop();
    },
  };
};
