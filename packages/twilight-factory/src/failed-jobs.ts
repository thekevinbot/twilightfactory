import { readFile } from 'node:fs/promises';
import path from 'node:path';
import * as gh from 'twilight-gh';
import { database } from './dirsql.js';
import { JOB_LOGS_DIR } from './job-logs.js';
import { runAnnotations } from './run-annotations.js';

const FAILED = ['failure', 'timed_out', 'cancelled'];

interface Job {
  id: number;
  name: string;
  conclusion: string;
  step: string | null;
  error: string | null;
}

// A code block, so Markdown leaves the `>` in each test's name alone.
const testLines = (tests: string[]) =>
  tests.length === 0 ? [] : ['  - Failing tests:', ...['```', ...tests.flatMap(test => test.split('\n')), '```'].map(line => `    ${line}`)];

const failureText = ({ test, message }: { test: string; message: string | null }) =>
  [
    test,
    ...(message ?? '')
      .split('\n')
      .filter(Boolean)
      .map(text => `  ${text}`),
  ].join('\n');

// A run's failed jobs from the sync's copy of it, which holds each one's failed step, error, annotations and failing tests (#3394).
export const failedJobsSection = async (cwd: string, runId: number): Promise<string[]> => {
  const db = database(cwd);
  const [jobs, failures, annotated] = await Promise.all([
    db.query(`SELECT id, name, conclusion, step, error FROM run_jobs WHERE run = ? AND conclusion IN (${FAILED.map(() => '?').join(', ')}) ORDER BY id`, [
      runId,
      ...FAILED,
    ]) as unknown as Promise<Job[]>,
    db.query('SELECT job, test, message FROM run_failures WHERE run = ? ORDER BY rowid', [runId]) as unknown as Promise<
      { job: string; test: string; message: string | null }[]
    >,
    runAnnotations(cwd, runId),
  ]).catch(() => [[], [], new Map<string, string[]>()] as const);
  if (jobs.length === 0) {
    return [];
  }
  const lines = jobs.map(({ name, conclusion, step, error }) => {
    const where = `, in step \`${step ?? 'unknown'}\`${error ? ' before its tests ran' : ''}`;
    const why = error ? `: ${error}` : '';
    const tests = failures.filter(failure => failure.job === name).map(failureText);
    return [`- ${name}: ${conclusion}${where}${why}`, ...(annotated.get(name) ?? []).map(message => `  - ${message}`), ...testLines(tests)].join('\n');
  });
  return ['Failed jobs:', ...lines];
};

// Each failed job of run `id` from the sync's copy, with its log from its failed step on, like `gh run view
// --log-failed`. Undefined when the copy holds none of their logs yet.
export const storedFailedRunLog = async (cwd: string, id: number) => {
  const db = database(cwd);
  await db.ready;
  const jobs = await db.query('SELECT id, name, step FROM run_jobs WHERE run = ? AND conclusion IN (?, ?, ?) ORDER BY id', [id, ...FAILED]);
  if (jobs.length === 0) {
    return `No failed jobs in run ${id}.`;
  }
  const logs = await Promise.all(
    jobs.map(async ({ id: job, name, step }) => {
      const log = await readFile(path.join(cwd, JOB_LOGS_DIR, `${job}.log`), 'utf8').catch(() => undefined);
      const failed = typeof step === 'string' ? step : 'unknown';
      return log === undefined ? undefined : `## ${String(name)}: failed in step ${failed}\n${gh.failedSection(log, failed, Number.POSITIVE_INFINITY)}`;
    }),
  );
  const read = logs.filter(log => log !== undefined);
  return read.length === 0 ? undefined : read.join('\n\n');
};
