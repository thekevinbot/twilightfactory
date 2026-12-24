import * as gh from 'twilight-gh';
import { type Family, type Fire, numbers, type Row, text } from './store-rows.js';

interface Read {
  run: gh.ActionsRun;
  row: Row;
  progress: gh.TestsProgress | undefined;
  key: string;
}
interface Runs {
  all: Read[];
  typicalMs: number | undefined;
  yieldable: gh.LowPriorityRun[];
}

// A run that ended longer ago than this is no news to a tf that just started, nor to a waiting `tf test`.
const RECENT_MS = 60 * 60_000;

const RECENT_GREEN = 10;

const toRun = (row: Row): gh.Run => ({
  id: Number(row.id),
  status: text(row.status),
  conclusion: text(row.conclusion),
  createdAt: text(row.created),
  headSha: text(row.sha),
  displayTitle: text(row.title),
  url: text(row.url),
  ...(row.started ? { startedAt: text(row.started) } : {}),
  ...(row.ended ? { updatedAt: text(row.ended) } : {}),
});

const tests = (rows: Row[]) => (rows.length === 0 ? {} : { list: rows.map(each => ({ test: text(each.test), message: text(each.message) })) });

const toJob = (job: Row, failures: Row[], flaky: Row[]): gh.RunJob => {
  const failed = tests(failures.filter(failure => failure.job === job.name)).list;
  const retried = tests(flaky.filter(each => each.job === job.id)).list;
  return {
    id: Number(job.id),
    name: text(job.name),
    status: text(job.status),
    conclusion: text(job.conclusion),
    startedAt: text(job.started),
    completedAt: text(job.ended),
    ...(job.step ? { step: text(job.step) } : {}),
    ...(job.error ? { error: text(job.error) } : {}),
    ...(failed ? { failures: failed } : {}),
    ...(retried ? { flaky: retried } : {}),
  };
};

const toActionsRun = (row: Row, jobs: gh.RunJob[]): gh.ActionsRun => ({
  id: Number(row.id),
  workflow: text(row.workflow),
  name: text(row.name),
  title: text(row.title),
  event: text(row.event),
  branch: text(row.branch),
  sha: text(row.sha),
  status: text(row.status),
  conclusion: row.conclusion === null ? null : text(row.conclusion),
  attempt: Number(row.attempt ?? 1),
  pullRequests: numbers(row.pull_requests),
  createdAt: text(row.created),
  startedAt: row.started === null ? null : text(row.started),
  updatedAt: row.ended === null ? null : text(row.ended),
  url: text(row.url),
  ...(jobs.length > 0 ? { jobs } : {}),
});

const byRun = (rows: Row[], field: string) => {
  const grouped = new Map<unknown, Row[]>();
  for (const row of rows) {
    grouped.set(row[field], [...(grouped.get(row[field]) ?? []), row]);
  }
  return grouped;
};

const low = (run: gh.ActionsRun) => gh.isLowPriority({ displayTitle: run.title });

// GitHub Actions has no run priority (#2816): a low-priority run gives way to a normal run created after it that waits.
const yieldableOf = (all: Read[]) => {
  const waiting = all.filter(({ run }) => gh.waitingForRunner({ status: run.status }) && !low(run)).map(({ run }) => Date.parse(run.createdAt));
  const newestWaiting = Math.max(Number.NEGATIVE_INFINITY, ...waiting);
  return all
    .filter(({ run }) => low(run) && run.status !== 'completed' && Date.parse(run.createdAt) < newestWaiting)
    .map(({ run }) => ({ id: run.id, workflow: run.workflow }));
};

const endedLately = ({ run }: Read) => run.status === 'completed' && Date.now() - Date.parse(run.updatedAt ?? run.createdAt) < RECENT_MS;

const median = (values: number[]) => {
  const sorted = values.toSorted((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const above = sorted[middle];
  return above === undefined || sorted.length % 2 === 1 ? above : ((sorted[middle - 1] ?? above) + above) / 2;
};

// How long the newest green train runs took (#2725).
const typicalOf = (all: Read[]) =>
  median(
    all
      .filter(({ run }) => run.workflow === gh.TRAIN_WORKFLOW && run.conclusion === 'success')
      .toSorted((a, b) => b.run.id - a.run.id)
      .slice(0, RECENT_GREEN)
      .map(({ run }) => Date.parse(run.updatedAt ?? '') - Date.parse(run.startedAt ?? run.createdAt))
      .filter(ms => ms > 0),
  );

const activity = (fire: Fire, { run, row, progress, key }: Read, typicalMs: number | undefined) => {
  if (run.workflow === gh.TRAIN_WORKFLOW) {
    fire('train_run.activity', `${run.id}:${key}`, { run: toRun(row), jobs: run.jobs ?? [], progress, typicalMs } satisfies gh.TrainRun);
  }
};

const ran = (fire: Fire, read: Read) => {
  const { run, row, key } = read;
  fire('runs.run', `${run.id}:${key}`, run);
  if (run.workflow === gh.PR_WORKFLOW && endedLately(read)) {
    fire('test_run.completed', `${run.id}`, {
      ...toRun(row),
      branch: run.branch,
      failures: run.conclusion === 'success' ? [] : gh.testFailures(run.jobs ?? []),
    });
  }
};

// Runs: each whose row, jobs or progress changed, the low-priority ones to yield, `tf test` runs and running trains.
export const runFamily: Family<Runs> = {
  tables: ['runs', 'run_jobs', 'run_failures', 'run_flaky', 'check_runs'],
  read: async query => {
    const [rows, jobs, failures, flaky, checks] = await Promise.all([
      query('SELECT id, workflow, name, title, event, branch, sha, status, conclusion, attempt, pull_requests, created, started, ended, url FROM runs'),
      query('SELECT run, id, name, status, conclusion, started, ended, step, error FROM run_jobs'),
      query('SELECT run, job, test, message FROM run_failures'),
      query('SELECT run, job, test, message FROM run_flaky'),
      query('SELECT sha, name, title, summary FROM check_runs ORDER BY id'),
    ]);
    const [jobsOf, failuresOf, flakyOf, checksOf] = [byRun(jobs, 'run'), byRun(failures, 'run'), byRun(flaky, 'run'), byRun(checks, 'sha')];
    const all = rows.map(row => {
      const run = toActionsRun(
        row,
        (jobsOf.get(row.id) ?? []).map(job => toJob(job, failuresOf.get(row.id) ?? [], flakyOf.get(row.id) ?? [])),
      );
      const progress = gh.progressOf(
        (checksOf.get(row.sha) ?? []).map(check => ({
          name: text(check.name),
          output: { title: check.title as string | null, summary: check.summary as string | null },
        })),
      );
      return { run, row, progress, key: JSON.stringify([run, progress]) };
    });
    return { all, typicalMs: typicalOf(all), yieldable: yieldableOf(all) };
  },
  changes: (before, now, fire) => {
    if (JSON.stringify(before.yieldable) !== JSON.stringify(now.yieldable) && now.yieldable.length > 0) {
      fire('runs.yield', JSON.stringify(now.yieldable), now.yieldable);
    }
    const known = new Map(before.all.map(read => [read.run.id, read.key]));
    for (const read of now.all) {
      if (known.get(read.run.id) !== read.key) {
        ran(fire, read);
        activity(fire, read, now.typicalMs);
      }
    }
  },
  replay: (state, type, fire) => {
    if (type === 'runs.yield' && state.yieldable.length > 0) {
      fire('runs.yield', JSON.stringify(state.yieldable), state.yieldable);
    }
    // A train already running when tf starts has nothing new to say until its next step.
    if (type === 'train_run.activity') {
      for (const read of state.all) {
        if (read.run.status !== 'completed') {
          activity(fire, read, state.typicalMs);
        }
      }
    }
    // One that ended while tf was down, or before `tf test` listened, is still news (#3541).
    if (type === 'runs.run' || type === 'test_run.completed') {
      const only: Fire = (fired, key, data) => fired === type && fire(fired, key, data);
      for (const read of state.all) {
        if (endedLately(read)) {
          ran(only, read);
        }
      }
    }
  },
};
