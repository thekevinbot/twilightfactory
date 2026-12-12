/**
 * The mod keeps working when the worktree its session started in is removed (#903).
 */
import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'curtaincall-cli/vitest';
import { expect } from 'vitest';
import { startClaude } from '../../utils/claude-code.ts';
import { cleanUpUnits, loopUnit, specRepo, stopUnit, unitShow, units } from '../../utils/systemd.ts';
import { wiremockEnv, wiremockRequests } from '../../utils/wiremock.ts';
import { gitRepo } from '../../utils/repos.ts';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

/**
 * tf removes a merged issue's worktree, even one a session sits in (#903). Later starts of the loop must run from the main
 * checkout, not the missing folder.
 */
test("It keeps starting tf's loop from the main checkout once the session's worktree is removed", async ({ terminal }) => {
  const { log } = await wiremockRequests();
  const name = specRepo();
  cleanUpUnits(name);
  const repo = realpathSync(gitRepo(name));
  const worktree = path.join(repo, '.worktrees', 'issue-1');
  execFileSync('git', ['worktree', 'add', '-q', worktree, '-b', 'issue-1'], { cwd: repo, stdio: 'ignore' });
  startClaude(terminal, worktree, mod, { ...wiremockEnv('pr-pane/recent', log, 'gho_mod'), TF_REFRESH_MS: '300' }, { cols: 160 });
  const loop = loopUnit(name);
  await expect.poll(() => units(name), { timeout: 15_000 }).toContain(loop);
  execFileSync('git', ['worktree', 'remove', '--force', worktree], { cwd: repo, stdio: 'ignore' });
  stopUnit(loop);
  await expect.poll(() => unitShow(loop, 'LoadState', 'WorkingDirectory'), { timeout: 15_000 }).toEqual({ LoadState: 'loaded', WorkingDirectory: repo });
}, 60_000);
