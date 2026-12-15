import { type Row, type Table, list, readJson, text } from './table.js';

export const RUNS: Table[] = [
  // Every GitHub Actions run in the repository, .twilightfactory/runs/<id>.json (#2688, #2707), beside the issues and
  // pull requests. `workflow` is its file's name, such as `train-tests.yml`; `pull_requests` the numbers GitHub links it
  // to, as a JSON array for json_each. `ended` is when GitHub last touched a finished run, null while it runs.
  {
    name: 'runs',
    ddl: 'CREATE TABLE runs (id INTEGER PRIMARY KEY, workflow TEXT, name TEXT, title TEXT, event TEXT, branch TEXT, sha TEXT, status TEXT, conclusion TEXT, attempt INTEGER, pull_requests TEXT, created TEXT, started TEXT, ended TEXT, url TEXT)',
    glob: '.twilightfactory/runs/*.json',
    onFile: file => {
      const rows: Row[] = [];
      const run = readJson(file);
      if (run === undefined) {
        return rows;
      }
      if (!Number.isInteger(run?.id)) {
        return rows;
      }
      rows.push({
        id: run.id,
        workflow: text(run.workflow),
        name: text(run.name),
        title: text(run.title),
        event: text(run.event),
        branch: text(run.branch),
        sha: text(run.sha),
        status: text(run.status),
        conclusion: text(run.conclusion),
        attempt: Number.isInteger(run.attempt) ? run.attempt : null,
        pull_requests: JSON.stringify(Array.isArray(run.pullRequests) ? run.pullRequests : []),
        created: text(run.createdAt),
        started: text(run.startedAt),
        ended: run.status === 'completed' ? text(run.updatedAt) : null,
        url: text(run.url),
      });
      return rows;
    },
  },
  // Each job of a finished run's latest attempt. A failed one has `step`, the step it failed in, and `error`, the log line
  // that says why its tests never ran, when they didn't.
  {
    name: 'run_jobs',
    ddl: 'CREATE TABLE run_jobs (run INTEGER, id INTEGER, name TEXT, status TEXT, conclusion TEXT, started TEXT, ended TEXT, step TEXT, error TEXT, PRIMARY KEY (run, id))',
    glob: '.twilightfactory/runs/*.json',
    onFile: file => {
      const rows: Row[] = [];
      const run = readJson(file);
      if (run === undefined) {
        return rows;
      }
      if (!(Number.isInteger(run?.id) && Array.isArray(run.jobs))) {
        return rows;
      }
      const filled = (value: unknown) => (typeof value === 'string' && value !== '' ? value : null);
      for (const job of run.jobs) {
        rows.push({
          run: run.id,
          id: job.id,
          name: filled(job.name),
          status: filled(job.status),
          conclusion: filled(job.conclusion),
          started: filled(job.startedAt),
          ended: filled(job.completedAt),
          step: filled(job.step),
          error: filled(job.error),
        });
      }
      return rows;
    },
  },
  // Each failing test a finished run's failed jobs name in their logs, with its message, as vitest prints them.
  {
    name: 'run_failures',
    ddl: 'CREATE TABLE run_failures (run INTEGER, job TEXT, test TEXT, message TEXT)',
    glob: '.twilightfactory/runs/*.json',
    onFile: file => {
      const rows: Row[] = [];
      const run = readJson(file);
      if (run === undefined) {
        return rows;
      }
      if (!(Number.isInteger(run?.id) && Array.isArray(run.jobs))) {
        return rows;
      }
      for (const job of run.jobs) {
        for (const failure of list(job.failures)) {
          rows.push({ run: run.id, job: job.name, test: failure.test, message: failure.message });
        }
      }
      return rows;
    },
  },
  // Each annotation on a finished run's failed jobs, which tells a test failure from a timeout, a cancel or a lost runner
  // (#3394). `job` is the job's id, as in run_jobs.
  {
    name: 'run_annotations',
    ddl: 'CREATE TABLE run_annotations (run INTEGER, job INTEGER, name TEXT, message TEXT)',
    glob: '.twilightfactory/runs/*.json',
    onFile: file => {
      const rows: Row[] = [];
      const run = readJson(file);
      if (run === undefined) {
        return rows;
      }
      if (!(Number.isInteger(run?.id) && Array.isArray(run.jobs))) {
        return rows;
      }
      for (const job of run.jobs) {
        for (const message of list(job.annotations)) {
          if (typeof message === 'string') {
            rows.push({ run: run.id, job: job.id, name: job.name, message });
          }
        }
      }
      return rows;
    },
  },
  // Each test a passed run's jobs retried before it passed, which tf files as flaky.
  {
    name: 'run_flaky',
    ddl: 'CREATE TABLE run_flaky (run INTEGER, job INTEGER, test TEXT, message TEXT)',
    glob: '.twilightfactory/runs/*.json',
    onFile: file => {
      const rows: Row[] = [];
      const run = readJson(file);
      if (run === undefined) {
        return rows;
      }
      if (!(Number.isInteger(run?.id) && Array.isArray(run.jobs))) {
        return rows;
      }
      for (const job of run.jobs) {
        for (const test of list(job.flaky)) {
          const name = typeof test === 'string' ? test : test?.test;
          if (typeof name === 'string') {
            rows.push({ run: run.id, job: job.id, test: name, message: text(test?.message) });
          }
        }
      }
      return rows;
    },
  },
];
