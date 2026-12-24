/**
 * One loop runs for each repository, and every `tf` command finds it at one socket. Two would each act on GitHub, and a
 * loop that ends badly must not leave the socket useless (#1542, #1635).
 */
import { beforeAll, describe, expect, test } from 'vitest';
import { runTf } from '../../../utils/command.ts';
import { idleGitHub } from '../../../utils/github.ts';
import { runLoop, tfStatus } from '../../../utils/loop.ts';
import { checkout } from '../../../utils/repo.ts';
import { mainRun, seedStore } from '../../../utils/store.ts';
import { whenDone } from '../../../utils/when-done.ts';

const repo = 'acme/widgets';

// A loop that answers `tf status`.
const running = async () => {
  const { cwd, sha } = await checkout(repo);
  await seedStore(cwd, {
    'main.json': { sha },
    'runs/1.json': mainRun(1, sha),
  });
  const github = await idleGitHub(repo, sha);
  whenDone(github.stop);
  const loop = await runLoop(cwd, github.env);
  whenDone(loop.stop);
  await tfStatus(cwd, loop.env, 30_000);
  return { cwd, loop };
};

/** `tf run` by hand, or a second Claude Code in the checkout, while the loop runs. */
describe('A second loop for a repository', () => {
  let second: Awaited<ReturnType<typeof runTf>>;
  let status = '';
  beforeAll(async () => {
    const { cwd, loop } = await running();
    second = await runTf(cwd, loop.env, 'run');
    status = await tfStatus(cwd, loop.env);
  }, 60_000);

  /** It once took the socket from the first, and `tf status` stopped answering (#1635). The mod takes exit code 3 to mean another loop runs. */
  test('It says one already runs and ends, and the first still answers', () => {
    expect(second).toEqual({
      code: 3,
      stdout: '',
      stderr: `tf: a loop for ${repo} already runs; this one exits\n`,
    });
    expect(status).toMatch(/^State: \S+/m);
  });
});

/** A loop killed outright leaves its socket's file behind. */
describe('A loop started after one was killed', () => {
  let status = '';
  beforeAll(async () => {
    const { cwd, loop } = await running();
    loop.stop();
    await loop.exited;
    const next = await runLoop(cwd, loop.env);
    whenDone(next.stop);
    status = await tfStatus(cwd, loop.env, 30_000);
  }, 60_000);

  /** Otherwise every `tf` command after a crash finds no loop (#1542). */
  test('It answers in its place', () => {
    expect(status).toMatch(/^State: \S+/m);
  });
});
