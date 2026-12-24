/** How the sync polls: what a quiet cycle costs, how it pages, how it backs off, and what it reads only now and then. */
import { afterEach, describe, expect, test } from 'vitest';
import { github, issueNode, listed, until } from './github.ts';

let gh: Awaited<ReturnType<typeof github>>;
afterEach(() => gh?.stop());

const HOUR_S = 3600;

const refusal = (reset: number) => ({
  status: 403,
  body: { message: 'API rate limit exceeded' },
  headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset) },
});

const graphqlReads = async () => (await gh.requests()).filter(request => request.url === '/graphql').length;

/** One token serves tf and every agent, so a poll that finds nothing must cost next to nothing. */
describe('polling', () => {
  /** GitHub answers an unchanged list with 304, which costs no rate limit; then nothing is read or written. */
  test('It reads and writes nothing more when GitHub answers not modified', async () => {
    gh = await github();
    await gh.rest('GET', '/issues\\?state=all.*', { body: [listed(3)], headers: { ETag: '"v1"' } });
    await gh.rest('GET', '/issues\\?state=all.*', { status: 304, text: '' }, { 'If-None-Match': { equalTo: '"v1"' } });
    await gh.item(3, issueNode(3));
    const sync = gh.start();
    await sync.cycle();
    await sync.cycle();
    const reads = await graphqlReads();
    const written = await gh.modified('issues/3.json');
    await sync.cycle();
    expect(await graphqlReads()).toBe(reads);
    expect(await gh.modified('issues/3.json')).toBe(written);
  });

  /** The same answer read twice leaves the file alone, so dirsql sees no change. */
  test('It leaves a file untouched when its contents are the same', async () => {
    gh = await github();
    await gh.rest('GET', '/issues\\?state=all.*', { body: [listed(3)] });
    await gh.item(3, issueNode(3));
    const sync = gh.start();
    await sync.cycle();
    const written = await gh.modified('issues/3.json');
    await sync.cycle();
    expect(await gh.modified('issues/3.json')).toBe(written);
  });

  /** A list longer than a page follows GitHub's next link. */
  test('It follows the next page', async () => {
    gh = await github();
    await gh.rest('GET', '/issues\\?state=all.*', {
      body: [listed(1)],
      headers: { Link: `<${process.env.WIREMOCK_URL}/repos/acme/widgets/issues?page=2&state=all>; rel="next"` },
    });
    await gh.rest('GET', '/issues\\?page=2.*', { body: [listed(2)] });
    await gh.item(1, issueNode(1));
    await gh.item(2, issueNode(2));
    await gh.start().cycle();
    expect((await gh.file('issues/2.json'))?.number).toBe(2);
  });

  /** Many changed items go in chunks of fifty per GraphQL query, so one query never grows past GitHub's limits. */
  test('It reads many changed items in chunks', async () => {
    gh = await github();
    const numbers = Array.from({ length: 120 }, (_, index) => index + 1);
    await gh.rest('GET', '/issues\\?state=all.*', { body: numbers.map(number => listed(number)) });
    await gh.items(numbers.map(number => issueNode(number)));
    await gh.start().cycle();
    const sizes = (await gh.requests()).filter(request => request.url === '/graphql').map(request => request.body.split('issueOrPullRequest(').length - 1);
    expect(Math.max(...sizes)).toBe(50);
    expect((await gh.file('issues/120.json'))?.number).toBe(120);
  });

  /** Out of rate limit, the sync waits for the reset instead of spending requests that will fail. */
  test('It stops reading until the rate limit resets', async () => {
    gh = await github();
    const reset = Math.ceil(Date.now() / 1000) + 3600;
    await gh.rest('GET', '/actions/runs\\?.*', {
      status: 403,
      body: { message: 'API rate limit exceeded' },
      headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset) },
    });
    const sync = gh.start();
    await sync.cycle();
    expect(gh.errors.some(error => error.startsWith('runs: GitHub rate limit'))).toBe(true);
    gh.errors.length = 0;
    const before = (await gh.requests()).length;
    await sync.cycle();
    expect((await gh.requests()).length).toBe(before);
  });

  /** GitHub's GraphQL rate limit comes back as an error in a 200; it pauses the sync the same way. */
  test('It stops reading when GraphQL is rate limited', async () => {
    gh = await github();
    await gh.rest('GET', '/issues\\?state=all.*', { body: [listed(3)] });
    await gh.graphqlAnswer(
      { errors: [{ type: 'RATE_LIMITED', message: 'API rate limit exceeded' }] },
      { 'x-ratelimit-reset': String(Math.ceil(Date.now() / 1000) + 3600) },
    );
    const sync = gh.start();
    await sync.cycle();
    expect(gh.errors.some(error => error.startsWith('items: GitHub rate limit'))).toBe(true);
    gh.errors.length = 0;
    const before = (await gh.requests()).length;
    await sync.cycle();
    expect((await gh.requests()).length).toBe(before);
  });

  /** sync.json carries when the pause ends, so the pane can say why nothing moves; it goes once GitHub answers again (#594). */
  test('It says until when it is paused, and no longer once GitHub answers', async () => {
    gh = await github();
    const reset = Math.ceil(Date.now() / 1000) + HOUR_S;
    await gh.rest('GET', '/actions/runs\\?.*', refusal(reset));
    await gh.start().cycle();
    gh.errors.length = 0;
    expect((await gh.file('sync.json'))?.pausedUntil).toBe(new Date(reset * 1000).toISOString());
    await gh.rest('GET', '/actions/runs\\?.*', { body: { total_count: 0, workflow_runs: [] } });
    await gh.start().cycle();
    expect(await gh.file('sync.json')).toEqual({ syncedAt: expect.any(String) });
  });

  /**
   * Nothing in the store moves while GitHub fails, so sync.json carries since when and GitHub's own words, for the pane to
   * show. One failure is common and says nothing; two in a row do. It goes once GitHub answers again (#3396).
   */
  test('It says since when GitHub fails, and no longer once it answers', async () => {
    gh = await github();
    await gh.rest('GET', '/actions/runs\\?.*', { status: 401, body: { message: 'Bad credentials' } });
    const sync = gh.start();
    await until(async () => (await gh.file('sync.json')) !== undefined);
    expect((await gh.file('sync.json'))?.failing).toBeUndefined();
    await sync.cycle();
    gh.errors.length = 0;
    const known = await gh.file('sync.json');
    expect(known?.failing).toEqual({ since: expect.any(String), error: expect.stringContaining('Bad credentials') });
    await gh.rest('GET', '/actions/runs\\?.*', { body: { total_count: 0, workflow_runs: [] } });
    await sync.cycle();
    expect(await gh.file('sync.json')).toEqual({ syncedAt: known?.syncedAt });
  });

  /** Releases and rulesets change rarely; they're read on a slower clock. */
  test('It writes releases and rulesets', async () => {
    gh = await github();
    await gh.rest('GET', '/releases.*', {
      body: [
        {
          id: 4,
          tag_name: 'v1.2.0',
          name: 'v1.2.0',
          target_commitish: 'main',
          html_url: 'r4',
          draft: false,
          prerelease: false,
          created_at: '2026-12-14T00:00:00Z',
          published_at: '2026-12-14T00:01:00Z',
        },
      ],
    });
    await gh.rest('GET', '/rulesets\\?.*', { body: [{ id: 6 }] });
    await gh.rest('GET', '/rulesets/6', { body: { id: 6, name: 'train', enforcement: 'active' } });
    await gh.start().cycle();
    expect(await gh.file('releases/releases.json')).toEqual([
      {
        id: 4,
        tag: 'v1.2.0',
        name: 'v1.2.0',
        target: 'main',
        url: 'r4',
        draft: false,
        prerelease: false,
        createdAt: '2026-12-14T00:00:00Z',
        publishedAt: '2026-12-14T00:01:00Z',
      },
    ]);
    expect(await gh.file('rulesets.json')).toEqual([{ id: 6, name: 'train', enforcement: 'active' }]);
  });

  /** The slow reads don't repeat on every cycle. */
  test('It reads releases once per slow interval', async () => {
    gh = await github();
    const sync = gh.start();
    await sync.cycle();
    await sync.cycle();
    expect((await gh.requests()).filter(request => request.url.startsWith('/repos/acme/widgets/releases'))).toHaveLength(1);
  });
});

/** tf waits for the store's first full read, so an empty store is told apart from one not yet read (#3396). */
describe('first read', () => {
  /** sync.json carries when the first cycle ended, and keeps it as the cursor moves. */
  test('It marks the store read once its first cycle ends', async () => {
    gh = await github();
    await gh.rest('GET', '/issues\\?state=all.*', { body: [listed(3)] });
    await gh.item(3, issueNode(3));
    const sync = gh.start();
    await sync.cycle();
    const first = (await gh.file('sync.json'))?.syncedAt;
    expect(Date.parse(String(first))).toBeGreaterThan(0);
    await sync.cycle();
    expect((await gh.file('sync.json'))?.syncedAt).toBe(first);
  });

  /** A refused read leaves the store empty, and tf must not take that for a repository with nothing open (#3396). */
  test('It does not mark the store read when GitHub refuses the first read', async () => {
    gh = await github();
    await gh.rest('GET', '/issues\\?.*', refusal(Math.ceil(Date.now() / 1000) + HOUR_S));
    await gh.start().cycle();
    gh.errors.length = 0;
    expect((await gh.file('sync.json'))?.syncedAt).toBeUndefined();
    await gh.rest('GET', '/issues\\?.*', { body: [] });
    await gh.start().cycle();
    expect((await gh.file('sync.json'))?.syncedAt).toEqual(expect.any(String));
  });
});
