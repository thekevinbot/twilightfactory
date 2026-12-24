/**
 * What the sync does when GitHub fails, stalls or runs short of calls. tf and every agent share one token, so a failing
 * read must neither lose what changed nor spend the calls that are left (#409, #836, #2378).
 */
import { afterEach, describe, expect, test } from 'vitest';
import { github, issueNode, listed, run, until } from './github.ts';

let gh: Awaited<ReturnType<typeof github>>;
let spare: typeof gh | undefined;
afterEach(async () => {
  await gh?.stop();
  await spare?.stop();
  spare = undefined;
});

const RUNS = '/actions/runs\\?.*';
const ISSUES = '/issues\\?state=all.*';
const ETAG = '"v1"';
const FAST_MS = 10;

const asked = async (part: string) => (await gh.requests()).filter(({ url }) => url.includes(part)).length;

// A list GitHub answers once in full, then with 304 while it is unchanged.
const unchanging = async (route: string, body: unknown) => {
  await gh.rest('GET', route, { body, headers: { ETag: ETAG } });
  await gh.rest('GET', route, { status: 304, text: '' }, { 'If-None-Match': { equalTo: ETAG } });
};

/** GitHub lists a change once. If reading it then fails, the list says nothing new the next time. */
describe('a read that fails', () => {
  /** #3 is retitled, and the read of it fails. The next cycle reads it, though the list is unchanged since. */
  test('It reads a changed issue on the next cycle', async () => {
    gh = await github();
    await gh.rest('GET', ISSUES, { body: [listed(3)] });
    await gh.item(3, issueNode(3));
    const sync = gh.start();
    await sync.cycle();
    await unchanging(ISSUES, [listed(3, '2026-12-14T01:00:00Z')]);
    await gh.graphqlAnswer({ errors: [{ message: 'Something went wrong' }] });
    await sync.cycle();
    expect(gh.errors.some(error => error.startsWith('items: '))).toBe(true);
    gh.errors.length = 0;
    await gh.item(3, issueNode(3, { title: 'Retitled' }));
    await sync.cycle();
    expect((await gh.file('issues/3.json'))?.title).toBe('Retitled');
  });

  /** Run 9 failed, and the read of its jobs fails. The next cycle reads them, though the list of runs is unchanged since. */
  test('It reads a failed run’s jobs on the next cycle', async () => {
    gh = await github();
    await unchanging(RUNS, { total_count: 1, workflow_runs: [run(9, { conclusion: 'failure' })] });
    await gh.rest('GET', '/actions/runs/9/jobs.*', { status: 502 });
    const sync = gh.start();
    await sync.cycle();
    expect(gh.errors.some(error => error.startsWith('runs: '))).toBe(true);
    // The history, read behind the first cycle, asks for the same jobs.
    await until(async () => gh.errors.some(error => error.startsWith('history: ')));
    gh.errors.length = 0;
    await gh.rest('GET', '/actions/runs/9/jobs.*', { body: { total_count: 0, jobs: [] } });
    await sync.cycle();
    expect((await gh.file('runs/9.json'))?.jobs).toEqual([]);
  });

  /** With the first read of the issues failed, the store is empty, and tf must not take that for a repository with none (#3396). */
  test('It does not mark the store read when the first read of the issues fails', async () => {
    gh = await github();
    await gh.rest('GET', '/issues\\?.*', { status: 502 });
    const sync = gh.start();
    await sync.cycle();
    gh.errors.length = 0;
    expect((await gh.file('sync.json'))?.syncedAt).toBeUndefined();
    await gh.rest('GET', '/issues\\?.*', { body: [] });
    await sync.cycle();
    expect((await gh.file('sync.json'))?.syncedAt).toEqual(expect.any(String));
  });

  /** The list of runs fails on every read while the issues answer, so the runs are asked for less and less often (#2378). */
  test('It waits twice as long after each failure, and reads the rest as often as before', async () => {
    gh = await github();
    await gh.rest('GET', RUNS, { status: 502 });
    gh.start({ intervalMs: FAST_MS });
    await until(async () => (await asked('/issues?state=all')) >= 10);
    const reads = await asked('/actions/runs?');
    expect(reads).toBeGreaterThanOrEqual(2);
    expect(reads).toBeLessThanOrEqual(5);
    gh.errors.length = 0;
  });
});

/** GitHub sometimes holds an answer back for minutes, and everything behind it once waited (#836). */
describe('a read that stalls', () => {
  const NONE = { total_count: 0, workflow_runs: [] };

  /** The first answer stalls and the second comes at once, so nothing fails and the runs are written. */
  test('It asks once more', async () => {
    gh = await github();
    await gh.rest('GET', RUNS, { body: { total_count: 1, workflow_runs: [run(9)] } });
    await gh.rest('GET', RUNS, { body: NONE, delayMs: 5000, once: true });
    await gh.start({ stallMs: 60 }).cycle();
    expect((await gh.file('runs/9.json'))?.id).toBe(9);
  });

  /** Every answer stalls. The sync gives up, and the cycle ends with everything else written. */
  test('It goes on without a read that stalls again', async () => {
    gh = await github();
    await gh.rest('GET', RUNS, { body: NONE, delayMs: 5000 });
    await gh.start({ stallMs: 40 }).cycle();
    expect(new Set(gh.errors)).toEqual(new Set([expect.stringMatching(/^runs: .*timeout/i)]));
    gh.errors.length = 0;
    expect((await gh.file('main.json'))?.sha).toBe('main1');
  });
});

/** The calls left must last until GitHub's limit resets, or tf stands still until then (#409). */
describe('few calls left', () => {
  /**
   * Ten calls are left for the next minute, so the sync's next cycle waits, whatever its interval. A second sync at the
   * same interval has calls to spare, and its cycles are the clock (#3658).
   */
  test('It spaces its cycles out to last until the reset', async () => {
    gh = await github();
    const headers = {
      'x-ratelimit-limit': '5000',
      'x-ratelimit-remaining': '10',
      'x-ratelimit-reset': String(Math.ceil(Date.now() / 1000) + 60),
    };
    await gh.rest('GET', '/issues\\?.*', { body: [], headers });
    await gh.start({ intervalMs: FAST_MS }).cycle();
    const before = (await gh.requests()).length;
    const other = await github();
    spare = other;
    other.start({ intervalMs: FAST_MS });
    await until(async () => (await other.requests()).filter(({ url }) => url.includes('/issues?state=all')).length >= 5);
    expect((await gh.requests()).length).toBe(before);
  });
});

/** GitHub answers a request that names no version with its default one, whose shapes tf doesn't read (#2378). */
describe('the API version', () => {
  /** Every request of a cycle with an item to read, REST and GraphQL alike. */
  test('It is named by every request', async () => {
    gh = await github();
    await gh.rest('GET', ISSUES, { body: [listed(3)] });
    await gh.item(3, issueNode(3));
    await gh.start().cycle();
    const versions = (await gh.requests()).map(({ version }) => version);
    expect(versions.length).toBeGreaterThan(5);
    expect(new Set(versions)).toEqual(new Set(['2026-03-10']));
  });
});
