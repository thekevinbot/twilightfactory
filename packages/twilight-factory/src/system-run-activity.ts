import * as gh from 'twilight-gh';
import { TRAIN_CHECK } from './train-refs.js';

const minutes = (ms: number) => {
  const whole = Math.max(0, Math.floor(ms / 60_000));
  return whole < 60 ? `${whole}m` : `${Math.floor(whole / 60)}h${String(whole % 60).padStart(2, '0')}m`;
};

const specs = (progress: gh.TestsProgress) => {
  const count = `running specs, ${progress.done} of ${progress.total}`;
  return progress.failed.length > 0 ? `${count}, ${progress.failed.length} failed` : count;
};

// The step names are train-tests.yml's; any other step before them is setup.
const STEPS: Record<string, string> = {
  'GitHub sync specs': 'running GitHub sync specs',
  'Timing budgets': 'running timing budgets',
  'Spec prose': 'running spec prose',
  'Real Claude Code': 'waiting for the specs on real Claude Code',
};

const stepDoing = (step: string, progress: gh.TestsProgress | undefined) => {
  if (step === 'Specs') {
    return progress ? specs(progress) : 'running specs';
  }
  return STEPS[step] ?? (step.startsWith('Post ') || step === 'Complete job' ? 'finishing' : 'setting up');
};

// How long it has run, and when it should end against recent green train runs (#2725), drawn as the clock (#2952).
const timing = (run: gh.Run, typicalMs: number | undefined, now: number): { elapsed: string[]; due?: { ends: string; totalMs: number } } => {
  const started = Date.parse(run.startedAt ?? run.createdAt);
  if (Number.isNaN(started)) {
    return { elapsed: [] };
  }
  const elapsed = [minutes(now - started)];
  return typicalMs ? { elapsed, due: { ends: new Date(started + typicalMs).toISOString(), totalMs: typicalMs } } : { elapsed };
};

// From the sync's copy, so the tab sends no read of its own (#2595).
const doing = (run: gh.Run, activity: gh.TrainRun | undefined) => {
  const { jobs = [], progress, typicalMs } = activity ?? {};
  // The job with the suite, and not the short one beside it on Claude Code itself.
  const main = jobs.find(({ name }) => name === TRAIN_CHECK);
  const job = main?.status === 'in_progress' ? main : undefined;
  let now = 'running';
  if (gh.waitingForRunner(run) || (main && gh.waitingForRunner(main))) {
    now = 'waiting for a runner';
  } else if (job?.step) {
    now = stepDoing(job.step, progress);
  } else if (progress) {
    now = specs(progress);
  }
  const { elapsed, due } = timing(run, typicalMs, Date.now());
  return { doing: [now, ...elapsed].join(', '), runUrl: job ? `${run.url}/job/${job.id}` : run.url, ...(due ? { due } : {}) };
};

const failures = (activity: gh.TrainRun | undefined) => {
  const { failed = [], messages = {} } = activity?.progress ?? {};
  return failed.length > 0 ? { failures: failed.map(name => ({ name, message: messages[name] ?? '' })) } : {};
};

// A running train run's step, job and failures, else the run that ended, when there is one.
export const runActivity = (
  found: gh.Run | null,
  run: 'none' | 'running' | 'passed' | 'failed' | 'cancelled',
  trainRun: (runId: number) => gh.TrainRun | undefined,
) => {
  if (!found) {
    return {};
  }
  return run === 'running' ? { ...doing(found, trainRun(found.id)), ...failures(trainRun(found.id)) } : { runUrl: found.url };
};
