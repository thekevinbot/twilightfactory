/** The x key marks an issue row as busy before tf's loop answers (#1070). */
import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall';
import { test } from 'curtaincall/vitest';
import { afterEach, expect } from 'vitest';
import { startClaude, stubBin } from '../../utils/claude-code.ts';
import { proxyEnv, proxyRequests, requestLog } from '../../utils/proxy.ts';
import { gitRepo } from '../../utils/repos.ts';
import { cli } from '../../utils/tf.ts';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

// Claude Code's dark theme, drawn in truecolor.
const WARNING = 'ffc107';

// #91's busy mark: the spinner's first frame, in place of the row's own icon left of its text.
const BUSY = /◐(?=\s+#91 Open and in review)/u;

const closes = (log: string, part: string) =>
  requestLog(log).some(({ method, url, body }) => method === 'PATCH' && url.endsWith(part) && body.includes('"closed"'));

const loops: ChildProcess[] = [];
afterEach(() => {
  for (const child of loops.splice(0)) {
    child.kill('SIGKILL');
  }
});

/**
 * x waits on tf's loop before it closes anything; a stopped loop holds it there, so the row must already show the
 * close is under way (#1070).
 */
test("x marks the row at once, before tf's loop answers, and the mark clears once the close lands", async ({ terminal }) => {
  const { log } = await proxyRequests();
  const cwd = await gitRepo();
  const systemd = path.join(mkdtempSync(path.join(tmpdir(), 'tf-systemd-')), 'argv');
  writeFileSync(systemd, '');
  const env = {
    ...proxyEnv('claude-code/issue-view-open-pr', log),
    GH_TOKEN: 'gho_mod',
    COLORTERM: 'truecolor',
    TF_SPIN_FRAME: '0',
    TF_SYSTEMD_LOG: systemd,
    XDG_RUNTIME_DIR: mkdtempSync(path.join(tmpdir(), 'tf-runtime-')),
  };
  const loopEnv = { ...process.env, ...env, PATH: `${stubBin()}:${process.env.PATH}` };
  const loop = spawn(cli[0], [...cli.slice(1), 'run'], { cwd, env: loopEnv, stdio: 'ignore' });
  loops.push(loop);
  await expect.poll(() => spawnSync(cli[0], [...cli.slice(1), 'active', '--json'], { cwd, env: loopEnv }).status, { timeout: 15_000 }).toBe(0);
  const term = startClaude(terminal, { mod, env, cols: 160, cwd });
  await expectTerminal(term.getByText(/#91 /)).toBeVisible({ timeout: 15_000 });
  term.write('\x18');
  term.write('\t');
  await expectTerminal(term.getByText('x close')).toBeVisible({ timeout: 15_000 });
  loop.kill('SIGSTOP');
  term.write('x');
  await expectTerminal(term.getByText(BUSY)).toHaveFgColor(WARNING, { timeout: 5000 });
  expect(closes(log, '/issues/91')).toBe(false);
  loop.kill('SIGCONT');
  await expect.poll(() => closes(log, '/issues/91'), { timeout: 15_000 }).toBe(true);
  await expectTerminal(term.getByText(BUSY)).notToBeVisible({ timeout: 15_000 });
}, 60_000);
