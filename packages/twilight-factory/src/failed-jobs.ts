import { database } from './dirsql.js';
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
