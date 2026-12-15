import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import * as gh from 'twilight-gh';
import { database } from './dirsql.js';
import { JOB_LOGS_DIR } from './job-logs.js';
import { storeTimedOut } from './run-annotations.js';
import { RUNS_DIR } from './scheduled-agents.js';

interface RunRow {
  id: number;
  branch: string | null;
  sha: string;
  status: string | null;
  conclusion: string | null;
  created: string | null;
  started: string | null;
  ended: string | null;
  title: string | null;
  url: string | null;
}

const toRun = (row: RunRow): gh.Run & { headBranch: string } => ({
  id: row.id,
  status: row.status ?? '',
  conclusion: row.conclusion ?? '',
  createdAt: row.created ?? '',
  headSha: row.sha,
  displayTitle: row.title ?? '',
  url: row.url ?? '',
  startedAt: row.started ?? undefined,
  updatedAt: row.ended ?? undefined,
  headBranch: row.branch ?? '',
});

const RUNS = 'SELECT id, branch, sha, status, conclusion, created, started, ended, title, url FROM runs WHERE workflow = ?';

// A train agent's runs are the newest finished, tested runs of the trains; otherwise main's newest runs.
const pick = async (cwd: string, count: number, workflow: string | undefined, trains: boolean) => {
  const db = database(cwd);
  await db.ready;
  const timedOut = storeTimedOut(cwd);
  const settle = async (run: gh.Run & { headBranch: string }) =>
    run.status === 'completed' && run.conclusion === 'cancelled' && (await timedOut(run.id)) ? { ...run, conclusion: 'timed_out' } : run;
  if (!trains) {
    const rows = (await db.query(`${RUNS} AND branch = 'main' ORDER BY id DESC LIMIT ?`, [workflow ?? gh.WORKFLOW, count])) as unknown as RunRow[];
    return Promise.all(rows.map(row => settle(toRun(row))));
  }
  const rows = (await db.query(`${RUNS} AND status = 'completed' ORDER BY id DESC`, [workflow ?? gh.TRAIN_WORKFLOW])) as unknown as RunRow[];
  const found: (gh.Run & { headBranch: string })[] = [];
  for (const row of rows) {
    if (found.length === count) {
      break;
    }
    const run = await settle(toRun(row));
    if (gh.isTrainBranch(run.headBranch) && gh.tested(run)) {
      found.push(run);
    }
  }
  return found;
};

const jobsOf = async (cwd: string, run: number) =>
  (
    (await database(cwd).query('SELECT id, name, status, conclusion, started, ended FROM run_jobs WHERE run = ? ORDER BY id', [run])) as unknown as {
      id: number;
      name: string | null;
      status: string | null;
      conclusion: string | null;
      started: string | null;
      ended: string | null;
    }[]
  ).map(job => ({
    id: job.id,
    name: job.name ?? '',
    status: job.status ?? '',
    conclusion: job.conclusion ?? '',
    startedAt: job.started ?? '',
    completedAt: job.ended ?? '',
  }));

// runs.json lists the runs, newest first; <id>/jobs.json each run's jobs, and <id>/<job id>.log each job's log the sync
// kept. All from the store: tf reads no runs or logs from GitHub (#3393, #3396).
export const writeScheduledRuns = async (cwd: string, dir: string, count: number, workflow: string | undefined, trains: boolean) => {
  const root = path.join(dir, RUNS_DIR);
  await rm(root, { recursive: true, force: true });
  await mkdir(root, { recursive: true });
  const runs = await pick(cwd, count, workflow, trains);
  for (const run of runs) {
    const jobs = await jobsOf(cwd, run.id);
    await mkdir(path.join(root, String(run.id)), { recursive: true });
    await writeFile(path.join(root, String(run.id), 'jobs.json'), `${JSON.stringify(jobs, null, 2)}\n`);
    for (const job of jobs) {
      const log = await readFile(path.join(cwd, JOB_LOGS_DIR, `${job.id}.log`), 'utf8').catch(() => '');
      await writeFile(path.join(root, String(run.id), `${job.id}.log`), log);
    }
  }
  await writeFile(path.join(root, 'runs.json'), `${JSON.stringify(runs, null, 2)}\n`);
};
