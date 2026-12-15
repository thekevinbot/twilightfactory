/**
 * An agent's worktree gets the repo's install before the agent starts, so its commits pass the lint hook (#1265). The
 * specs run `tf run` on a claimed issue and read the worktree it makes (#2370).
 */
import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { wiremockEnv, wiremockRequests } from '../../../utils/wiremock.ts';
import { gitRepo } from '../../../utils/repos.ts';
import { cli, runtimeDir } from '../../../utils/tf.ts';

const STATE_FILE = '.state/agent/agent.json';

const started: ChildProcess[] = [];
afterEach(() => {
  for (const child of started.splice(0)) {
    child.kill('SIGKILL');
  }
});

const setup = async (config: string) => {
  const cwd = realpathSync(await gitRepo());
  writeFileSync(path.join(cwd, '.twilightfactory.toml'), config);
  const { log } = await wiremockRequests();
  const env = {
    ...process.env,
    ...wiremockEnv('agent-requests/start', log, 'gho_worktree_setup'),

    TF_REFRESH_MS: '200',
    TF_WATCH_MS: '200',
    XDG_RUNTIME_DIR: runtimeDir(),
  };
  const child = spawn(cli[0], [...cli.slice(1), 'run'], { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
  started.push(child);
  let output = '';
  child.stdout.on('data', (chunk: Buffer) => {
    output += chunk.toString();
  });
  return { dir: path.join(cwd, '.worktrees', 'issue-12'), output: () => output };
};

/** Reads this repo's real config, so the lint hook that `just install` sets up is in place in every agent worktree. */
test("This repo's worktree_setup installs dependencies", () => {
  const toml = readFileSync(new URL('../../../../.twilightfactory.toml', import.meta.url), 'utf8');
  expect(/^worktree_setup = "(?<command>.*)"$/m.exec(toml)?.groups?.command ?? '').toMatch(/\bjust install\b/);
});
