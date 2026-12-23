/** `tf release <sha>`, which the pane's button runs once Kevin confirms: it cuts only the release tf offers right now (#1538). */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { repo } from '../../../utils/claude-pool.ts';
import { idleGitHub } from '../../../utils/github.ts';
import { runLoop, tfStatus } from '../../../utils/loop.ts';
import { checkout } from '../../../utils/repo.ts';
import { mainRun, seedStore } from '../../../utils/store.ts';

/** Main passed its tests and the repository has never released, so its first release is due at main's head. */
describe('tf release', () => {
  let world: Awaited<ReturnType<typeof boot>>;
  const boot = async () => {
    const { cwd, sha } = await checkout(repo);
    const github = await idleGitHub(repo, sha);
    await seedStore(cwd, {
      'main.json': { branch: 'main', sha },
      'runs/1.json': mainRun(1, sha),
      [`statuses/${sha}.json`]: { sha, statuses: [] },
      'releases/releases.json': [],
    });
    const loop = await runLoop(cwd, github.env);
    await tfStatus(cwd, loop.env, 15_000);
    const release = (at: string) =>
      promisify(execFile)('tf', ['release', at], {
        cwd,
        env: { ...process.env, ...loop.env },
      });
    const cut = async () =>
      (await github.requests())
        .filter(
          ({ method, absoluteUrl }) =>
            method === 'POST' && absoluteUrl.endsWith('/releases'),
        )
        .map(({ body }) => JSON.parse(body).target_commitish);
    return { sha, github, loop, release, cut };
  };
  beforeEach(async () => {
    world = await boot();
  }, 60_000);
  afterEach(async () => {
    world.loop.stop();
    await world.github.stop();
  });

  /** It prints the new release's page, for whoever ran it to open. */
  test("It cuts the release at main's head and prints where it is", async () => {
    const { stdout } = await world.release(world.sha);
    expect(stdout).toContain(`https://github.com/${repo}/releases/2`);
    expect(await world.cut()).toEqual([world.sha]);
  });

  /** Main can move between the question and the answer. Kevin confirmed one commit, so another must not ship. */
  test('It refuses a commit that is no longer the one on offer, and cuts nothing', async () => {
    await expect(world.release('a'.repeat(40))).rejects.toMatchObject({
      code: 1,
      stderr: expect.stringContaining(
        "tf: couldn't release: no release due at aaaaaaa",
      ),
    });
    expect(await world.cut()).toEqual([]);
  });
});
