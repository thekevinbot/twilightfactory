import { errorLine, failures, flakyTests, STEP_FAILED, skippedTests } from '../jobs.js';
import { type Api, RateLimited } from './api.js';
import * as shape from './shapes.js';
import type { Store } from './store.js';

const RECENT_MS = 60 * 60_000;
const TRAIN = 'train-tests.yml';

interface ListedJob {
  id: number;
  name: string;
  status: string;
  conclusion: string | null;
  started_at: string;
  completed_at: string | null;
  steps?: { name: string; status?: string; conclusion: string | null }[];
}

interface Annotation {
  message: string | null;
}

const failedStep = (conclusion: string | null) => conclusion !== null && STEP_FAILED.has(conclusion);

// A read GitHub has no answer for is empty; one the rate limit refused is asked for again later.
const orElse =
  <T>(empty: T) =>
  (error: unknown): T => {
    if (error instanceof RateLimited) {
      throw error;
    }
    return empty;
  };

// Whether the jobs read for one are the other's: a run started again has new ones.
const sameAttempt = (known: shape.RunFile | undefined, run: shape.RunFile): known is shape.RunFile =>
  known?.status === 'completed' && run.status === 'completed' && known.attempt === run.attempt;

// A completed run's jobs, with each failed job's step, annotations and test failures from its log.
export const runJobs = (github: Api, files: Store, at: string) => {
  const log = async (id: number) => {
    const text = await github.text(`${at}/actions/jobs/${id}/logs`).catch(orElse(''));
    await files.writeText(`job-logs/${id}.log`, text);
    return text;
  };

  const annotations = (id: number) =>
    github
      .pages<Annotation>(`${at}/check-runs/${id}/annotations?per_page=100`, 'once')
      .then(({ data }) => data.map(({ message }) => message ?? '').filter(Boolean))
      .catch(orElse<string[]>([]));

  const withFlaky = (found: Record<string, unknown>, text: string) => {
    const flaky = flakyTests(text);
    return flaky.length > 0 ? { ...found, flaky } : found;
  };

  const failed = async (job: ListedJob, found: Record<string, unknown>) => {
    const steps = (job.steps ?? []).map(({ name, conclusion }) => ({ name, conclusion }));
    const failedAt = steps.findIndex(({ conclusion }) => failedStep(conclusion));
    const step = steps[failedAt]?.name ?? 'unknown';
    const [notes, text] = await Promise.all([annotations(job.id), log(job.id)]);
    const detail = failedAt >= 0 && skippedTests(steps, failedAt) ? { error: errorLine(text, step) } : { failures: failures(text) };
    return withFlaky({ ...found, step, annotations: notes, ...detail }, text);
  };

  const jobOf = (job: ListedJob) => ({
    id: job.id,
    name: job.name,
    status: job.status,
    conclusion: job.conclusion ?? '',
    startedAt: job.started_at,
    completedAt: job.completed_at ?? '',
  });

  const jobsAt = (run: shape.RunFile) => `${at}/actions/runs/${run.id}/jobs?filter=latest&per_page=100`;

  // A running train's jobs, each with the step it is in, which the trains tab shows (#2574). Read on every cycle, so
  // the read is conditional.
  const live = async (run: shape.RunFile) => {
    const { data } = await github.get<{ jobs: ListedJob[] }>(jobsAt(run));
    return data.jobs.map(job => {
      const step = job.steps?.find(({ status }) => status === 'in_progress')?.name;
      return Object.assign(jobOf(job), step ? { step } : {});
    });
  };

  const details = async (run: shape.RunFile) => {
    const listed = await github.pages<ListedJob>(jobsAt(run), 'once');
    return Promise.all(
      listed.data.map(async job => {
        const found = jobOf(job);
        if (job.conclusion === 'success' && run.workflow === TRAIN) {
          return withFlaky(found, await log(job.id));
        }
        return failedStep(job.conclusion) ? failed(job, found) : found;
      }),
    );
  };

  // Jobs are read once a run completes, but a running train's as it goes. An old passed run's wait for the history, so they don't slow the first read.
  const listed = async (run: shape.RunFile, known: shape.RunFile | undefined) => {
    if (run.status !== 'completed') {
      return run.workflow === TRAIN ? live(run) : undefined;
    }
    if (known?.jobs && sameAttempt(known, run)) {
      return known.jobs;
    }
    const recent = Date.now() - Date.parse(run.updatedAt ?? run.createdAt) < RECENT_MS;
    const seenRunning = known !== undefined && known.status !== 'completed';
    return recent || seenRunning || run.conclusion === 'failure' ? details(run) : undefined;
  };

  const write = async (listedRun: shape.ListedRun) => {
    const run: shape.RunFile = shape.runFile(listedRun);
    const file = `runs/${run.id}.json`;
    const jobs = await listed(run, await files.read<shape.RunFile>(file));
    // The history may have read this run's jobs since.
    await files.update<shape.RunFile>(file, now => {
      const kept = jobs ?? (sameAttempt(now, run) ? now.jobs : undefined);
      return kept ? { ...run, jobs: kept } : run;
    });
  };

  // Reads the jobs of a run written without them.
  const fill = async (id: number) => {
    const file = `runs/${id}.json`;
    const run = await files.read<shape.RunFile>(file);
    if (run?.status !== 'completed' || run.jobs) {
      return;
    }
    const jobs = await details(run);
    await files.update<shape.RunFile>(file, now => (sameAttempt(now, run) ? { ...now, jobs } : undefined));
  };

  return { fill, write };
};
