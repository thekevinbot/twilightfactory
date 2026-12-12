/**
 * Only the oldest Claude Code session in a repository writes; later ones show read-only (#623).
 */
import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';
import { afterEach, expect, vi } from 'vitest';
import { startClaude } from '../../utils/claude-code.ts';
import { wiremockEnv, wiremockRequests } from '../../utils/wiremock.ts';
import { gitRepo } from '../../utils/repos.ts';
import { sessionUnit } from '../../utils/systemd.ts';
import { cli } from '../../utils/tf.ts';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

const loops: ChildProcess[] = [];
afterEach(() => {
  for (const child of loops.splice(0)) {
    child.kill('SIGKILL');
  }
});

// tf's loop answering before a Claude Code session starts beside it. `others` are the pids of sessions already open
// in the repository, each a real session unit.
const startWithLoop = async (terminal: Parameters<typeof startClaude>[0], others: number[]) => {
  for (const pid of others) {
    sessionUnit('thekevinscott/twilightfactory', pid);
  }
  const { log } = await wiremockRequests();
  const cwd = await gitRepo();
  const env = {
    ...wiremockEnv('pr-pane/recent', log, 'gho_mod'),

    XDG_RUNTIME_DIR: mkdtempSync(path.join(tmpdir(), 'tf-runtime-')),
  };
  const loopEnv = { ...process.env, ...env };
  loops.push(spawn(cli[0], [...cli.slice(1), 'run'], { cwd, env: loopEnv, stdio: 'ignore' }));
  await vi.waitFor(
    () => {
      if (spawnSync(cli[0], [...cli.slice(1), 'active', '--json'], { cwd, env: loopEnv }).status !== 0) {
        throw new Error('the loop does not answer yet');
      }
    },
    { timeout: 15_000 },
  );
  const term = startClaude(terminal, cwd, mod, env, { cols: 160 });
  await expectTerminal(term.getByText('tests running (plain)')).toBeVisible({ timeout: 15_000 });
  return term;
};

/** A second session that also wrote would race the first on GitHub and on agents. */
test('It shows read-only while an older Claude Code session in the repository is the active one', async ({ terminal }) => {
  const term = await startWithLoop(terminal, [1]);
  await expectTerminal(term.getByText('read-only: another session is active')).toBeVisible();
});

/** With no older session open, the pane drops the read-only label and acts. */
test('It writes when it is the oldest Claude Code session in the repository', async ({ terminal }) => {
  const term = await startWithLoop(terminal, []);
  expect(term.getByText('read-only').cells).toEqual([]);
});
