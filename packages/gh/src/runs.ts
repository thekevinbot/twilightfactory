import type { Octokit } from '@octokit/rest';

// Conventions tf sets up in every repo.
export const WORKFLOW = 'tests.yml';
// Agents check their pull requests with this one; tests.yml runs only on main and on fixes for a red main.
export const PR_WORKFLOW = 'pr-tests.yml';

export type Kind = 'plain' | 'measured';

export interface Run {
  id: number;
  status: string;
  conclusion: string;
  createdAt: string;
  headSha: string;
  displayTitle: string;
  url: string;
  // When its latest attempt started, and when GitHub last touched it: a finished run's end.
  startedAt?: string;
  updatedAt?: string;
}

// A workflow marks its runs low priority with a `run-name:` that starts with this, so the runs list alone tells them from
// normal runs (#2816).
export const LOW_PRIORITY = '[low]';
export const isLowPriority = (run: Pick<Run, 'displayTitle'>) => run.displayTitle.startsWith(LOW_PRIORITY);

export const runKind = (run: Pick<Run, 'displayTitle'>): Kind => (run.displayTitle.includes('(measured)') ? 'measured' : 'plain');

const split = (repo: string) => {
  const [owner = '', name = ''] = repo.split('/');
  return { owner, repo: name };
};

// GitHub reports a job that hit `timeout-minutes` as cancelled, same as a manual cancel; only this annotation tells them apart.
export const TIMEOUT_ANNOTATION = 'The job has exceeded the maximum execution time';

// Whether a cancelled run's jobs hit their timeout. Plain readers ask tf's copy of the run's annotations (#3394); none
// asked, a cancelled run stays cancelled.
export type TimedOut = (runId: number) => Promise<boolean>;
const neverTimedOut: TimedOut = async () => false;

const settle = async (run: Run, timedOut: TimedOut): Promise<Run> =>
  run.status === 'completed' && run.conclusion === 'cancelled' && (await timedOut(run.id)) ? { ...run, conclusion: 'timed_out' } : run;

export const isGreen = (run: Run) => run.status === 'completed' && run.conclusion === 'success';

// How long a finished run took, in seconds, or null when GitHub did not say.
export const duration = ({ startedAt, updatedAt }: Run) => {
  const seconds = (Date.parse(updatedAt ?? '') - Date.parse(startedAt ?? '')) / 1000;
  return Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds) : null;
};

export const isRed = (run: Run) => run.status === 'completed' && (run.conclusion === 'failure' || run.conclusion === 'timed_out');

// Cancelled, skipped and similar runs never finished testing, so tf acts as if they never happened.
// Created but no job started: on a run tf just started, the runners are full (#2330).
export const waitingForRunner = (run: Pick<Run, 'status'>) => ['queued', 'pending', 'requested'].includes(run.status);

export const tested = (run: Run) => run.status !== 'completed' || run.conclusion === 'success' || isRed(run);

// Picks from one listing, settling each candidate once however many picks read it.
export const picker = (listedRuns: Run[], timedOut: TimedOut = neverTimedOut) => {
  const settled = new Map<number, Promise<Run>>();
  const settledRun = (listed: Run) => {
    const known = settled.get(listed.id) ?? settle(listed, timedOut);
    settled.set(listed.id, known);
    return known;
  };
  return async (keep: (run: Run) => boolean, title = ''): Promise<Run | null> => {
    for (const listed of listedRuns) {
      if (!listed.displayTitle.includes(title)) {
        continue;
      }
      const run = await settledRun(listed);
      if (keep(run)) {
        return run;
      }
    }
    return null;
  };
};

export const TRAIN_WORKFLOW = 'train-tests.yml';

// Cancels a low-priority run so a normal run goes first (#2644, #2816). GitHub answers 409 for one that already finished, which is what was wanted.
export const cancelRun = async (github: Octokit, repo: string, runId: number): Promise<void> => {
  await github.rest.actions.cancelWorkflowRun({ ...split(repo), run_id: runId }).catch((error: unknown) => {
    if ((error as { status?: number }).status !== 409) {
      throw error;
    }
  });
};

// Dispatches a workflow on main with the inputs an agent's config names (#2643).
export const dispatchWorkflow = async (github: Octokit, repo: string, workflow: string, inputs: Record<string, string>): Promise<void> => {
  await github.rest.actions.createWorkflowDispatch({ ...split(repo), workflow_id: workflow, ref: 'main', inputs });
};
