/**
 * `tf run` exits when its code changes after a merge, and comes back seconds later (#1278). The pane treats that gap as
 * a restart, not a crash.
 */
import { cpSync, existsSync, mkdirSync, mkdtempSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';
import { expect, vi } from 'vitest';
import { startClaude } from '../../utils/claude-code.ts';
import { cleanUpUnits, loopJournal, loopUnit, specRepo, unitShow, units } from '../../utils/systemd.ts';
import { startLoop } from '../../utils/tf.ts';
import { wiremockEnv, wiremockRequests } from '../../utils/wiremock.ts';
import { gitRepo } from '../../utils/repos.ts';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));
const realCli = path.join(path.dirname(mod), 'dist/cli.js');

// A tf whose `tf pane` answers as the loop's does once `down` exists: the loop is gone.
const tfWithLoop = () => {
  const pkg = mkdtempSync(path.join(tmpdir(), 'tf-loop-restart-'));
  cpSync(mod, path.join(pkg, 'mod'), { recursive: true });
  mkdirSync(path.join(pkg, 'dist'));
  const down = path.join(pkg, 'down');
  const read = path.join(pkg, 'read');
  writeFileSync(
    path.join(pkg, 'dist/cli.js'),
    `import { existsSync, writeFileSync } from 'node:fs';\nif (process.argv[2] === 'pane' && existsSync(${JSON.stringify(down)})) { writeFileSync(${JSON.stringify(read)}, ''); throw new Error("tf's loop did not answer: start it with \`tf run\`"); }\nimport(${JSON.stringify(realCli)});\n`,
  );
  // Older than the stand-in loop unit, so the mod takes that loop for current and doesn't stop it.
  utimesSync(path.join(pkg, 'dist/cli.js'), 0, 0);
  return { pkg, down, read };
};

/**
 * `tf state` fails while the loop is gone. The pane says tf is restarting and keeps the last issue list instead of showing
 * an error.
 */
test('It shows a loop that exited on new code as restarting, not as an error, and keeps the last issues', async ({ terminal }) => {
  const { log } = await wiremockRequests();
  const { pkg, down, read } = tfWithLoop();
  const repo = specRepo();
  const cwd = gitRepo(repo);
  const journal = loopJournal(repo);
  const env = startLoop(cwd, { ...wiremockEnv('pr-pane/recent', log, 'gho_mod', repo) });
  const term = startClaude(terminal, cwd, path.join(pkg, 'mod'), env, { cols: 160 });
  await expectTerminal(term.getByText(/#\d+ /)).toBeVisible({ timeout: 15_000 });
  // The loop goes only once the mod has its exit line; the default clock reads nothing in between to clear the mark.
  await journal.write('tf: exiting: its code changed');
  await expectTerminal(term.getByText('tf restarting')).toBeVisible({ timeout: 10_000 });
  writeFileSync(down, '');
  await journal.write('changed: issues');
  await vi.waitFor(() => expect(existsSync(read)).toBe(true), { timeout: 10_000, interval: 100 });
  await expectTerminal(term.getByText('tf restarting')).toBeVisible({ timeout: 10_000 });
  await expectTerminal(term.getByText('did not answer')).notToBeVisible();
  await expectTerminal(term.getByText('ERROR')).notToBeVisible();
  await expectTerminal(term.getByText(/#\d+ /)).toBeVisible();
}, 40_000);

/** The loop's unit restarts on a clean exit after one second, so a code change costs seconds, not a manual restart. */
test("It has systemd start tf's loop again as soon as it exits on new code", async ({ terminal }) => {
  const { log } = await wiremockRequests();
  const repo = specRepo();
  cleanUpUnits(repo);
  startClaude(terminal, gitRepo(repo), mod, wiremockEnv('pr-pane/recent', log, 'gho_mod'), { cols: 160 });
  const loop = loopUnit(repo);
  await expect.poll(() => units(repo), { timeout: 15_000 }).toContain(loop);
  // The session's unit loads the loop's unit before the mod makes it, so its settings land a moment later.
  await expect.poll(() => unitShow(loop, 'Restart', 'RestartUSec'), { timeout: 15_000 }).toEqual({ Restart: 'on-success', RestartUSec: '1s' });
});
