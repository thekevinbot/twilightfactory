/** tf's loop after a crash (#1542). */
import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { wiremockEnv, wiremockRequests } from '../../../utils/wiremock.ts';
import { gitRepo } from '../../../utils/repos.ts';
import { sessionUnit, specRepo } from '../../../utils/systemd.ts';
import { cli } from '../../../utils/tf.ts';

const started: ChildProcess[] = [];
afterEach(() => {
  for (const child of started.splice(0)) {
    child.kill('SIGKILL');
  }
});

/** A loop killed with SIGKILL leaves its socket file behind. The next loop must take it over, or every `tf` command after a crash finds no loop (#1542). */
test("tf's loop restarted after a crash answers on the socket the dead loop left", async () => {
  const repo = specRepo();
  sessionUnit(repo, 1);
  const { log } = await wiremockRequests();
  const cwd = await gitRepo(repo);
  const runtime = mkdtempSync(path.join(tmpdir(), 'tf-runtime-'));
  const env = {
    ...process.env,
    ...wiremockEnv('pr-pane/recent', log, 'gho_run'),
    XDG_RUNTIME_DIR: runtime,
  };
  const run = () => {
    const child = spawn(cli[0], [...cli.slice(1), 'run'], { cwd, env, stdio: 'ignore' });
    started.push(child);
    return child;
  };
  const tf = (...args: string[]) => spawnSync(cli[0], [...cli.slice(1), ...args], { cwd, env, encoding: 'utf8' });

  const first = run();
  await expect.poll(() => tf('active', '--json').status, { timeout: 15_000 }).toBe(0);
  const exited = once(first, 'exit');
  first.kill('SIGKILL');
  await exited;
  const sockets = path.join(runtime, 'twilightfactory');
  const left = readdirSync(sockets).filter(name => name.endsWith('.sock'));
  expect(left).toHaveLength(1);
  expect(existsSync(path.join(sockets, left[0]))).toBe(true);

  run();
  await expect.poll(() => tf('active', '--json').stdout, { timeout: 15_000 }).toBe('{"session":"1"}\n');
});
