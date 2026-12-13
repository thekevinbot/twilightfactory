/** The x key closes an issue and the pull request that closes it (#1057). */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';
import { expect } from 'vitest';
import { startClaude } from '../../utils/claude-code.ts';
import { wiremockEnv, wiremockRequests, requestLog } from '../../utils/wiremock.ts';
import { gitRepo } from '../../utils/repos.ts';
import { cli } from '../../utils/tf.ts';
import { systemdEnv } from '../../utils/user-manager.ts';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

// The session tf's loop lets write, as `tf active` reports it, or none while no loop answers.
const activeSession = (cwd: string, env: Record<string, string>) => {
  const active = spawnSync(cli[0], [...cli.slice(1), 'active', '--json'], { cwd, env: { ...process.env, ...env }, encoding: 'utf8' });
  return active.status === 0 ? String(JSON.parse(active.stdout).session ?? '') : '';
};

const closes = (log: string, part: string) =>
  requestLog(log).some(({ method, url, body }) => method === 'PATCH' && url.endsWith(part) && body.includes('"closed"'));

/** Pull request #92 closes #91, so closing only the issue would leave its pull request open to land (#1057). */
test('x on an issue row closes the issue and the pull request that closes it, and the bar names the key', async ({ terminal }) => {
  const { log } = await wiremockRequests();
  const term = startClaude(terminal, await gitRepo(), mod, { ...wiremockEnv('claude-code/issue-view-open-pr', log, 'gho_mod') }, { cols: 160 });
  await expectTerminal(term.getByText(/#91 /)).toBeVisible({ timeout: 15_000 });
  term.write('\x18');
  term.write('\t');
  await expectTerminal(term.getByText('x close')).toBeVisible({ timeout: 15_000 });
  term.write('x');
  await expect.poll(() => closes(log, '/pulls/92'), { timeout: 15_000 }).toBe(true);
  await expect.poll(() => closes(log, '/issues/91'), { timeout: 15_000 }).toBe(true);
}, 60_000);

/**
 * With tf's loop answering, x asks it for the close write first, so the writes go through tf (#1062). The loop is the
 * one startClaude starts for the repository: a second `tf run` of the spec's own fought it for the socket and the port,
 * and timed the close out on a loaded runner (#3037).
 */
test("x closes the issue and its pull request while tf's loop runs", async ({ terminal }) => {
  const { log } = await wiremockRequests();
  const cwd = await gitRepo();
  const systemd = path.join(mkdtempSync(path.join(tmpdir(), 'tf-systemd-')), 'argv');
  writeFileSync(systemd, '');
  const env = {
    ...wiremockEnv('claude-code/issue-view-open-pr', log, 'gho_mod'),

    TF_SYSTEMD_LOG: systemd,
    XDG_RUNTIME_DIR: systemdEnv().XDG_RUNTIME_DIR,
  };
  const term = startClaude(terminal, cwd, mod, env, { cols: 160 });
  await expectTerminal(term.getByText(/#91 /)).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => activeSession(cwd, env), { timeout: 15_000 }).toMatch(/^\d+$/);
  term.write('\x18');
  term.write('\t');
  await expectTerminal(term.getByText('x close')).toBeVisible({ timeout: 15_000 });
  term.write('x');
  await expect.poll(() => closes(log, '/pulls/92'), { timeout: 15_000 }).toBe(true);
  await expect.poll(() => closes(log, '/issues/91'), { timeout: 15_000 }).toBe(true);
}, 60_000);
