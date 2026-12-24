/**
 * The sync's first read takes the open items and the last month's, so tf can start. Kevin wants every issue, pull
 * request and Actions run on disk (#2707), so the sync then fills in the older ones a step at a time, and leaves most
 * of GitHub's rate limit to tf and its agents.
 */
import { afterEach, describe, expect, test } from 'vitest';
import { github, issueNode, listed, pullNode, run, until } from './github.ts';

let gh: Awaited<ReturnType<typeof github>>;
afterEach(() => gh?.stop());

const LONG_AGO = '2026-01-05T10:00:00Z';
const OLD_LOG = ['FAIL tests/old.test.ts > It failed long ago', 'AssertionError: expected 1 to be 2', '##[error]Process completed with exit code 1.'].join(
  '\n',
);

// Run 9 on the first page of the listing and `older` on the second, `total` runs in all.
const twoPages = async (total: number, older: unknown[], headers: Record<string, string> = {}) => {
  const next = `${process.env.WIREMOCK_URL}/repos/acme/widgets/actions/runs?per_page=100&page=2`;
  await gh.rest('GET', '/actions/runs\\?.*', {
    body: { total_count: total, workflow_runs: [run(9)] },
    headers: { link: `<${next}>; rel="next"`, ...headers },
  });
  await gh.rest('GET', '/actions/runs\\?.*&page=2', { body: { total_count: total, workflow_runs: older } });
};

const asked = async (part: string) => (await gh.requests()).filter(({ url }) => url.includes(part)).length;

/** What GitHub had before tf started, past the first read. */
describe('history', () => {
  /** #2 and #3 closed long ago, so GitHub's list of the last month's changes leaves them out. */
  test('It writes the issues and pull requests that closed long before its first read', async () => {
    gh = await github();
    await gh.rest('GET', '/issues\\?.*', { body: [listed(4)] });
    await gh.items([
      issueNode(4),
      pullNode(3, { state: 'MERGED', updatedAt: LONG_AGO, mergedAt: LONG_AGO }),
      issueNode(2, { state: 'CLOSED', stateReason: 'COMPLETED', updatedAt: LONG_AGO }),
    ]);
    await gh.start().cycle();
    await until(async () => (await gh.file('issues/2.json')) !== undefined && (await gh.file('pull-requests/3.json')) !== undefined);
    expect((await gh.file('issues/2.json'))?.state).toBe('closed');
    expect((await gh.file('pull-requests/3.json'))?.state).toBe('merged');
  });

  /** Kevin's count of the bugs trains catch needs every failed run, with the tests that failed in it (#2688, #2913). */
  test('It writes the runs older than the newest hundred, a failed one with its failing tests', async () => {
    gh = await github();
    await gh.rest('GET', '/actions/runs/5/jobs.*', {
      body: { jobs: [{ id: 50, name: 'tests', status: 'completed', conclusion: 'failure', steps: [{ name: 'Tests', conclusion: 'failure' }] }] },
    });
    await gh.rest('GET', '/actions/jobs/50/logs', { text: OLD_LOG });
    await twoPages(3, [run(5, { conclusion: 'failure', updated_at: LONG_AGO }), run(4, { updated_at: LONG_AGO })]);
    await gh.start().cycle();
    await until(async () => (await gh.file('runs/4.json')) !== undefined && (await gh.file('runs/5.json')) !== undefined);
    expect(await gh.file('runs/5.json')).toMatchObject({ jobs: [{ failures: [{ test: 'tests/old.test.ts > It failed long ago' }] }] });
  });

  /** An old run that passed has its jobs read too, after tf's first read, so queries over job times see every run. */
  test('It reads the jobs of an old run that passed', async () => {
    gh = await github();
    await gh.rest('GET', '/actions/runs/9/jobs.*', { body: { jobs: [{ id: 90, name: 'tests', status: 'completed', conclusion: 'success' }] } });
    await gh.rest('GET', '/actions/runs\\?.*', { body: { total_count: 1, workflow_runs: [run(9, { updated_at: LONG_AGO })] } });
    await gh.start().cycle();
    await until(async () => (await gh.file('runs/9.json'))?.jobs !== undefined);
    expect(await gh.file('runs/9.json')).toMatchObject({ jobs: [{ id: 90, conclusion: 'success' }] });
  });

  /** The runs are listed again, and written again, while the history reads their jobs. Every run keeps its jobs (#3396). */
  test('It keeps the jobs of old runs listed again meanwhile', async () => {
    gh = await github();
    const ids = Array.from({ length: 20 }, (_, index) => index + 1);
    await gh.rest('GET', '/actions/runs/\\d+/jobs.*', { body: { jobs: [{ id: 90, name: 'tests', status: 'completed', conclusion: 'success' }] } });
    await gh.rest('GET', '/actions/runs\\?.*', { body: { total_count: ids.length, workflow_runs: ids.map(id => run(id, { updated_at: LONG_AGO })) } });
    gh.start({ intervalMs: 1 });
    const without = async () => {
      const files = await Promise.all(ids.map(id => gh.file(`runs/${id}.json`)));
      return ids.filter((_, index) => !files[index]?.jobs);
    };
    await expect.poll(without, { timeout: 300, interval: 10 }).toEqual([]);
  });

  /**
   * An old run is started again while the history waits for its jobs. The run stays the one in progress (#3396). Run 8's
   * jobs come after run 9's, so they say when run 9's were handled.
   */
  test('It leaves a run that was started again meanwhile as it is', async () => {
    gh = await github();
    const old = { updated_at: LONG_AGO };
    const list = (again: object) => gh.rest('GET', '/actions/runs\\?.*', { body: { total_count: 2, workflow_runs: [run(9, again), run(8, old)] } });
    const jobs = (id: number, delayMs: number) => gh.rest('GET', `/actions/runs/${id}/jobs.*`, { body: { jobs: [] }, delayMs });
    await jobs(9, 80);
    await jobs(8, 120);
    await list(old);
    const sync = gh.start();
    await until(async () => (await gh.file('sync.json')) !== undefined);
    await list({ status: 'in_progress', conclusion: null, run_attempt: 2 });
    await sync.cycle();
    await until(async () => (await gh.file('runs/8.json'))?.jobs !== undefined);
    expect(await gh.file('runs/9.json')).toMatchObject({ status: 'in_progress', attempt: 2 });
  });

  /** A log cut off by the rate limit is read again later, so a failed run is never kept as one with no failing tests. */
  test('It keeps no failed run whose log the rate limit refused', async () => {
    gh = await github();
    await gh.rest('GET', '/actions/runs/5/jobs.*', {
      body: { jobs: [{ id: 50, name: 'tests', status: 'completed', conclusion: 'failure', steps: [{ name: 'Tests', conclusion: 'failure' }] }] },
    });
    await gh.rest('GET', '/actions/jobs/50/logs', { status: 403, body: { message: 'API rate limit exceeded' }, headers: { 'retry-after': '3600' } });
    await gh.rest('GET', '/actions/runs\\?.*', { body: { total_count: 1, workflow_runs: [run(5, { conclusion: 'failure', updated_at: LONG_AGO })] } });
    await gh.start().cycle();
    expect(gh.errors.some(error => error.includes('GitHub rate limit'))).toBe(true);
    gh.errors.length = 0;
    expect((await gh.file('runs/5.json'))?.jobs).toBeUndefined();
  });

  /** Once every run is on disk, a restarted tf reads no older page again. */
  test('It reads no older page when it has as many runs as GitHub', async () => {
    gh = await github();
    await twoPages(1, []);
    await gh.start({ intervalMs: 10, slowMs: 20 }).cycle();
    await until(async () => (await asked('/releases')) >= 3);
    expect(await asked('&page=2')).toBe(0);
  });

  /** tf and every agent share one rate limit, so old runs wait while less than half of it is left. */
  test('It leaves history for later once half the rate limit is used', async () => {
    gh = await github();
    const reset = String(Math.ceil(Date.now() / 1000) + 3600);
    await twoPages(2, [run(4)], { 'x-ratelimit-limit': '5000', 'x-ratelimit-remaining': '2400', 'x-ratelimit-reset': reset });
    await gh.start({ intervalMs: 10, slowMs: 20 }).cycle();
    await until(async () => (await asked('/releases')) >= 3);
    expect(await asked('&page=2')).toBe(0);
  });
});
