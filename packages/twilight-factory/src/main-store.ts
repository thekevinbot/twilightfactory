import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import * as gh from 'twilight-gh';
import { database, onRowChange } from './dirsql.js';

// Main's inputs read from the sync's copy of GitHub (#3396): no read of GitHub of its own.
export type MainValues = Pick<
  gh.GHEvents,
  | 'main.run'
  | 'main.green_run'
  | 'main.completed_run'
  | 'main.head'
  | 'main.red_issues'
  | 'main.fixer_filed'
  | 'main.fix_passed'
  | 'main.dispatch_failed'
  | 'runs.newest'
  | 'runs.ci'
>;
export type MainType = keyof MainValues;

// Finds fixes merged before #1808 retired the label.
const RUN_CI_LABEL = 'run-ci';
const CI_WORKFLOWS = [gh.WORKFLOW, gh.TRAIN_WORKFLOW, gh.PR_WORKFLOW];
// The newest runs one GitHub list gives, which every value below picks from.
const LISTED = 100;

interface Row {
  id: number;
  workflow: string;
  branch: string;
  status: string | null;
  conclusion: string | null;
  created: string | null;
  started: string | null;
  ended: string | null;
  sha: string;
  title: string | null;
  url: string | null;
}

const toRun = (row: Row): gh.Run => ({
  id: row.id,
  status: row.status ?? '',
  conclusion: row.conclusion ?? '',
  createdAt: row.created ?? '',
  headSha: row.sha,
  displayTitle: row.title ?? '',
  url: row.url ?? '',
  ...(row.started ? { startedAt: row.started } : {}),
  ...(row.ended ? { updatedAt: row.ended } : {}),
});

const RUN_COLUMNS = 'id, workflow, branch, status, conclusion, created, started, ended, sha, title, url';

const treeOf = async (cwd: string, sha: string) => (await promisify(execFile)('git', ['rev-parse', `${sha}^{tree}`], { cwd, encoding: 'utf8' })).stdout.trim();

export const mainStore = (cwd: string) => {
  const db = database(cwd);
  const query = async <T>(sql: string, params: unknown[] = []) => {
    await db.ready;
    return (await db.query(sql, params)) as unknown as T[];
  };
  const branch = async () => (await query<{ branch: string | null }>('SELECT branch FROM main'))[0]?.branch ?? 'main';
  const head = async () => (await query<{ sha: string }>('SELECT sha FROM main'))[0]?.sha ?? '';
  const listed = async () => query<Row>(`SELECT ${RUN_COLUMNS} FROM runs ORDER BY created DESC, id DESC LIMIT ${LISTED}`);
  const mainRuns = async () => {
    const [rows, on] = await Promise.all([listed(), branch()]);
    return rows.filter(row => row.workflow === gh.WORKFLOW && row.branch === on).map(toRun);
  };
  // GitHub reports a job that hit its timeout as cancelled; only its annotation tells them apart.
  const timedOut: gh.TimedOut = async id =>
    (await query<{ n: number }>("SELECT count(*) AS n FROM run_annotations WHERE run = ? AND message LIKE ? || '%'", [id, gh.TIMEOUT_ANNOTATION]))[0]?.n !== 0;
  const pick = async (keep: (run: gh.Run) => boolean) => gh.picker(await mainRuns(), timedOut)(keep);
  const completed = () => pick(run => run.status === 'completed' && gh.tested(run));
  const statusesOf = async (sha: string) =>
    query<{ context: string; state: string }>('SELECT context, state FROM commit_statuses WHERE sha = ? ORDER BY created_at DESC', [sha]);
  const failedHead = async () => {
    const last = await completed();
    return last !== null && gh.isRed(last) ? last.headSha : undefined;
  };
  // While main's run failed and its head moved: whether the head is the latest fix's code and that fix's own run passed (#498).
  const fixPassed = async () => {
    const [run, sha] = await Promise.all([pick(gh.tested), head()]);
    if (run === null || run.status !== 'completed' || run.conclusion === 'success' || run.headSha === sha) {
      return false;
    }
    const [fix] = await query<{ head_sha: string }>(
      'SELECT head_sha FROM pull_requests WHERE merged_at IS NOT NULL AND EXISTS (SELECT 1 FROM json_each(labels) WHERE value = ?) ORDER BY merged_at DESC LIMIT 1',
      [RUN_CI_LABEL],
    );
    if (!fix) {
      return false;
    }
    const [own] = await query<Row>(`SELECT ${RUN_COLUMNS} FROM runs WHERE workflow = ? AND sha = ? ORDER BY id DESC LIMIT 1`, [gh.WORKFLOW, fix.head_sha]);
    if (own?.status !== 'completed' || own.conclusion !== 'success') {
      return false;
    }
    const trees = await Promise.all([treeOf(cwd, fix.head_sha), treeOf(cwd, sha)]).catch(() => undefined);
    return trees !== undefined && trees[0] === trees[1];
  };
  const values: { [K in MainType]: () => Promise<MainValues[K]> } = {
    'main.run': () => pick(gh.tested),
    'main.green_run': () => pick(gh.isGreen),
    'main.completed_run': completed,
    'main.head': head,
    'main.red_issues': async () =>
      (
        await query<{ number: number }>(
          "SELECT number FROM issues WHERE state = 'open' AND EXISTS (SELECT 1 FROM json_each(labels) WHERE value = ?) ORDER BY number",
          [gh.RED_LABEL],
        )
      ).map(({ number }) => number),
    'main.fixer_filed': async () => {
      const sha = await failedHead();
      return sha !== undefined && gh.fixerFiledIn((await statusesOf(sha)) as gh.CommitStatus[]);
    },
    'main.fix_passed': fixPassed,
    'main.dispatch_failed': async () => gh.dispatchFailedIn((await statusesOf(await head())) as gh.CommitStatus[]),
    'runs.newest': async () => {
      const found: Record<string, gh.Run> = {};
      const rows = await listed();
      for (const row of rows) {
        if (row.branch === 'main' && !(row.workflow in found)) {
          found[row.workflow] = toRun(row);
        }
      }
      return found;
    },
    'runs.ci': async () => {
      const own = (await listed()).filter(row => CI_WORKFLOWS.includes(row.workflow));
      const times = own.flatMap(row => [row.created, row.started, row.ended].map(at => Date.parse(at ?? '') || 0));
      return { going: own.some(row => row.status !== 'completed'), last: times.length === 0 ? null : Math.max(...times) };
    },
  };
  const synced = async () => typeof (await query<{ synced_at: string | null }>('SELECT synced_at FROM sync'))[0]?.synced_at === 'string';
  const listedStatuses = async (sha: string) => (await query<{ sha: string }>('SELECT sha FROM status_lists WHERE sha = ?', [sha])).length > 0;
  return {
    changes: (listener: () => void) => onRowChange(db, listener),
    synced,
    listedStatuses,
    read: <K extends MainType>(type: K) => values[type]() as Promise<MainValues[K]>,
  };
};
