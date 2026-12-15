/** 04-agent/02-create-worktree, seen through Claude Code with tf's mod. Specs moved from tests/specs-backup, one describe per old file. */
import type { ChildProcess } from 'node:child_process';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFileSync } from 'node:fs';
import { realpathSync } from 'node:fs';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach } from 'vitest';
import { expect } from 'vitest';
import { test } from 'vitest';
import { wiremockEnv } from '../../../utils-scheduled-to-be-deleted/wiremock.ts';
import { wiremockRequests } from '../../../utils-scheduled-to-be-deleted/wiremock.ts';
import { gitRepo } from '../../../utils-scheduled-to-be-deleted/repos.ts';
import { cli } from '../../../utils-scheduled-to-be-deleted/tf.ts';
import { runtimeDir } from '../../../utils-scheduled-to-be-deleted/tf.ts';
import { describe } from 'vitest';

/**
 * An agent's worktree gets the repo's install before the agent starts, so its commits pass the lint hook (#1265). The
 * specs run `tf run` on a claimed issue and read the worktree it makes (#2370).
 */
describe('agent-lifecycle/implementors/worktree-setup', () => {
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
    const child = spawn(cli[0], [...cli.slice(1), 'run'], {
      cwd,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    started.push(child);
    let output = '';
    child.stdout.on('data', (chunk: Buffer) => {
      output += chunk.toString();
    });
    return {
      dir: path.join(cwd, '.worktrees', 'issue-12'),
      output: () => output,
    };
  };

  /** The command from `.twilightfactory.toml` runs with the new worktree as its working directory, not the main checkout. */
  test('CREATE_WORKTREE runs worktree_setup in the new worktree', async () => {
    const { dir } = await setup('worktree_setup = "pwd > set-up"\n');
    const ran = path.join(dir, 'set-up');
    await expect
      .poll(
        () => (existsSync(ran) ? readFileSync(ran, 'utf8').trim() : undefined),
        { timeout: 20_000, interval: 200 },
      )
      .toBe(dir);
  }, 40_000);

  /** A failed install must not leave the worktree without a state file, or the agent machine would never start the agent. */
  test('CREATE_WORKTREE still writes the state file when worktree_setup fails', async () => {
    const { dir, output } = await setup('worktree_setup = "exit 3"\n');
    await expect
      .poll(output, { timeout: 20_000, interval: 200 })
      .toMatch(/^agent: start .*"kind":"issue","number":12\b/m);
    expect(
      JSON.parse(readFileSync(path.join(dir, STATE_FILE), 'utf8')),
    ).toMatchObject({ state: 'not-started' });
  }, 40_000);
});
