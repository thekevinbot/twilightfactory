/**
 * The mod restarts a loop that runs older code than the build on disk (#658).
 */
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'curtaincall-cli/vitest';
import { expect } from 'vitest';
import { startClaude } from '../../utils/claude-code.ts';
import { cleanUpUnits, dropIn, loopUnit, specRepo, unitShow } from '../../utils/systemd.ts';
import { wiremockEnv, wiremockRequests } from '../../utils/wiremock.ts';
import { gitRepo } from '../../utils/repos.ts';
import { systemdEnv } from '../../utils/user-manager.ts';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

const realCli = path.join(path.dirname(mod), 'dist/cli.js');

// tf's mod beside a build last made at `built`, in Unix seconds, and the repository's loop already running.
// A loop started before tf's code was last built runs the old code, and one from before it exited on new code
// never stops on its own (#658).
const startWithLoop = async (terminal: Parameters<typeof startClaude>[0], built: number) => {
  const { log } = await wiremockRequests();
  const pkg = mkdtempSync(path.join(tmpdir(), 'tf-stale-loop-'));
  cpSync(mod, path.join(pkg, 'mod'), { recursive: true });
  mkdirSync(path.join(pkg, 'dist'));
  const cli = path.join(pkg, 'dist/cli.js');
  writeFileSync(cli, `import(${JSON.stringify(realCli)});\n`);
  utimesSync(cli, built, built);
  const repo = specRepo();
  cleanUpUnits(repo);
  const loop = loopUnit(repo);
  execFileSync('systemd-run', ['--user', `--unit=${loop}`, 'sleep', 'infinity'], { stdio: 'ignore', env: { ...process.env, ...systemdEnv() } });
  const before = unitShow(loop, 'InvocationID').InvocationID;
  startClaude(
    terminal,
    gitRepo(repo),
    path.join(pkg, 'mod'),
    { ...wiremockEnv('pr-pane/recent', log, 'gho_mod'), GIT_SSH_COMMAND: 'ssh -i /robot' },
    { cols: 160 },
  );
  return { loop, before };
};

/**
 * A loop started before tf's code was last built runs the old code, and one from before it exited on new code never stops
 * on its own (#658). The build is an hour newer than the loop, so the mod stops it and starts it again.
 */
test("It stops tf's loop when the loop started before tf's code was built, so it starts again on the new code", async ({ terminal }) => {
  const { loop, before } = await startWithLoop(terminal, Math.floor(Date.now() / 1000) + 3600);
  await expect.poll(() => dropIn(loop, 'ssh.conf'), { timeout: 15_000 }).toBeDefined();
  await expect.poll(() => unitShow(loop, 'InvocationID').InvocationID, { timeout: 15_000 }).not.toBe(before);
});

/** A loop newer than the build is left alone, so the mod doesn't restart a healthy loop on every session. */
test("It leaves tf's loop running when the loop started after tf's code was built", async ({ terminal }) => {
  const { loop, before } = await startWithLoop(terminal, Math.floor(Date.now() / 1000) - 3600);
  // The mod writes the unit's drop-ins after it has checked the loop's age, so the check is done once they exist.
  await expect.poll(() => dropIn(loop, 'ssh.conf'), { timeout: 15_000 }).toBeDefined();
  expect(unitShow(loop, 'InvocationID', 'ActiveState')).toEqual({ InvocationID: before, ActiveState: 'active' });
});
