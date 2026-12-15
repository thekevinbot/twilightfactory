/** The sync writes main's head to `main.json` and the commit statuses tf reads to `statuses/<sha>.json`. */
import { afterEach, describe, expect, test } from 'vitest';
import { github, run } from './github.ts';

let gh: Awaited<ReturnType<typeof github>>;
afterEach(() => gh?.stop());

const status = (id: number | null, state: string, createdAt: string, context = 'tf') => ({
  id,
  context,
  state,
  description: null,
  target_url: null,
  created_at: createdAt,
});

/** main's head and its statuses are what the system machine reads to decide on a test run. */
describe('main', () => {
  /** The default branch and its head come from the branch's ref. */
  test('It writes main’s branch and head', async () => {
    gh = await github();
    await gh.mainAt('main2');
    await gh.start().cycle();
    expect(await gh.file('main.json')).toEqual({ branch: 'main', sha: 'main2' });
  });

  /** A new head on main shows up on the next cycle. */
  test('It follows main’s head as it moves', async () => {
    gh = await github();
    const sync = gh.start();
    await sync.cycle();
    await gh.mainAt('main3');
    await sync.cycle();
    expect((await gh.file('main.json'))?.sha).toBe('main3');
  });

  /** Statuses add up across reads, newest first, since GitHub's list keeps only the latest per context. */
  test('It keeps every status main’s head has had', async () => {
    gh = await github();
    await gh.rest('GET', '/commits/main1/statuses.*', { body: [status(1, 'pending', '2026-12-14T01:00:00Z')] });
    const sync = gh.start();
    await sync.cycle();
    await gh.rest('GET', '/commits/main1/statuses.*', { body: [status(2, 'success', '2026-12-14T02:00:00Z')] });
    await sync.cycle();
    expect(await gh.file('statuses/main1.json')).toEqual({
      sha: 'main1',
      statuses: [
        { id: 2, context: 'tf', state: 'success', description: null, url: null, createdAt: '2026-12-14T02:00:00Z' },
        { id: 1, context: 'tf', state: 'pending', description: null, url: null, createdAt: '2026-12-14T01:00:00Z' },
      ],
    });
  });

  /** A status with no id is told apart by its context, state and time, so the same one read twice stays one. */
  test('It keeps a status with no id once', async () => {
    gh = await github();
    await gh.rest('GET', '/commits/main1/statuses.*', { body: [status(null, 'failure', '2026-12-14T01:00:00Z')] });
    const sync = gh.start();
    await sync.cycle();
    await sync.cycle();
    expect((await gh.file<{ statuses: unknown[] }>('statuses/main1.json'))?.statuses).toHaveLength(1);
  });

  /** The fixer of a failing main works from the commit that failed, so its statuses are read too. */
  test('It writes the statuses of the commit main’s newest tests run failed on', async () => {
    gh = await github();
    await gh.rest('GET', '/actions/runs\\?.*', {
      body: { workflow_runs: [run(5, { conclusion: 'failure', head_sha: 'old1', updated_at: '2026-01-01T00:00:00Z' })] },
    });
    await gh.rest('GET', '/actions/runs/5/jobs.*', { body: { jobs: [] } });
    await gh.rest('GET', '/commits/old1/statuses.*', { body: [status(3, 'failure', '2026-12-14T01:00:00Z')] });
    await gh.start().cycle();
    expect((await gh.file<{ statuses: { id: number }[] }>('statuses/old1.json'))?.statuses.map(({ id }) => id)).toEqual([3]);
  });
});
