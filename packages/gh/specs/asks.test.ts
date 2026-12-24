/** After tf writes to GitHub, it asks the sync to read what it changed now, over the sync's socket, instead of waiting for the next poll. */
import { mkdtemp } from 'node:fs/promises';
import { get } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { askSync } from '../src/index.ts';
import { github, issueNode } from './github.ts';

let gh: Awaited<ReturnType<typeof github>>;
afterEach(() => gh?.stop());

const socketIn = async () => path.join(await mkdtemp(path.join(tmpdir(), 'gh-sync-')), 'sync.sock');

/** A write's effect shows in the store as soon as the write returns, so tf never acts on what it just changed as if it hadn't. */
describe('asks', () => {
  /** An issue tf just commented on is read again at once, even though the issue list hasn't moved. */
  test('It reads an item at once when asked', async () => {
    gh = await github();
    const socket = await socketIn();
    await gh.start({ socket }).cycle();
    await gh.item(7, issueNode(7, { title: 'Commented on' }));
    await askSync(socket, [7]);
    expect((await gh.file('issues/7.json'))?.title).toBe('Commented on');
  });

  /** A write that changes no item, like a dispatched run, still gets a read of everything polled. */
  test('It reads everything polled when asked with no items', async () => {
    gh = await github();
    const socket = await socketIn();
    await gh.start({ socket }).cycle();
    await gh.mainAt('main9');
    await askSync(socket, []);
    expect((await gh.file('main.json'))?.sha).toBe('main9');
  });

  /** Each open session asks every few seconds whether a sync runs, before it starts one. A read each time would spend the token's calls (#3396). */
  test('It says it runs without reading GitHub', async () => {
    gh = await github();
    const socket = await socketIn();
    await gh.start({ socket }).cycle();
    const before = (await gh.file('main.json'))?.sha;
    await gh.mainAt('main9');
    const status = await new Promise((resolve, reject) => {
      get({ socketPath: socket, path: '/' }, res => resolve(res.resume().statusCode)).on('error', reject);
    });
    expect(status).toBe(200);
    expect((await gh.file('main.json'))?.sha).toBe(before);
  });

  /** With no sync running, a write still succeeds; the sync reads it when it starts. */
  test('It answers without error when no sync is running', async () => {
    await expect(askSync(await socketIn(), [7])).resolves.toBeUndefined();
  });
});
