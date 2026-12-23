/** What main has gained since the newest release, which tf offers the next release from (#3397). */
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { askSync } from '../src/index.ts';
import { github } from './github.ts';

let gh: Awaited<ReturnType<typeof github>>;
afterEach(() => gh?.stop());

const release = (id: number, tag: string, createdAt: string, fields: Record<string, unknown> = {}) => ({
  id,
  tag_name: tag,
  name: tag,
  target_commitish: 'main',
  html_url: `r${id}`,
  draft: false,
  prerelease: false,
  created_at: createdAt,
  published_at: createdAt,
  ...fields,
});

const v1 = release(1, 'v1', '2026-12-01T00:00:00Z');
const v2 = release(2, 'v2', '2026-12-07T00:00:00Z');

const compared = (tag: string, sha: string, commits: number, files: string[]) =>
  gh.rest('GET', `/compare/${tag}\\.\\.\\.${sha}.*`, { body: { ahead_by: commits, files: files.map(filename => ({ filename })) } });

const compares = async () => (await gh.requests()).filter(({ url }) => url.includes('/compare/')).length;

/** The file names both ends of the comparison, so a reader can tell it from one main or a release has since left behind. */
describe('since the newest release', () => {
  /** A draft or a prerelease is not out yet, so neither is what the next release follows. */
  test('It writes the commits and files main has gained since the newest published release', async () => {
    gh = await github();
    await gh.rest('GET', '/releases.*', {
      body: [release(4, 'v4', '2026-12-10T00:00:00Z', { draft: true }), release(3, 'v3', '2026-12-09T00:00:00Z', { prerelease: true }), v1, v2],
    });
    await compared('v2', 'main1', 3, ['src/index.ts']);
    await gh.start().cycle();
    expect(await gh.file('release-since.json')).toEqual({ tag: 'v2', sha: 'main1', commits: 3, files: ['src/index.ts'] });
  });

  /** The answer for two fixed commits never changes, so a quiet cycle doesn't ask again. */
  test('It compares again only once main moves', async () => {
    gh = await github();
    await gh.rest('GET', '/releases.*', { body: [v1] });
    await compared('v1', 'main2', 5, ['src/other.ts']);
    const sync = gh.start();
    await sync.cycle();
    await sync.cycle();
    expect(await compares()).toBe(1);
    await gh.mainAt('main2');
    await sync.cycle();
    expect(await gh.file('release-since.json')).toEqual({ tag: 'v1', sha: 'main2', commits: 5, files: ['src/other.ts'] });
  });

  /** Releases are polled slowly. Without this, tf would go on offering a release it had just cut. */
  test('It reads a release tf just cut as soon as tf asks', async () => {
    gh = await github();
    await gh.rest('GET', '/releases.*', { body: [v1] });
    const socket = path.join(await mkdtemp(path.join(tmpdir(), 'gh-sync-')), 'sync.sock');
    await gh.start({ socket }).cycle();
    await gh.rest('GET', '/releases.*', { body: [v2, v1] });
    await askSync(socket, []);
    expect((await gh.file('release-since.json'))?.tag).toBe('v2');
  });

  /** A repository that never released has nothing to compare with. */
  test('It compares nothing when there is no release', async () => {
    gh = await github();
    await gh.start().cycle();
    expect(await compares()).toBe(0);
  });
});
