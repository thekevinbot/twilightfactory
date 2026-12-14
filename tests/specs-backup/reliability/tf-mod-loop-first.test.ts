/**
 * The mod starts tf's loop before it asks `tf state` for anything (#724).
 */
import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'curtaincall-cli/vitest';
import { expect } from 'vitest';
import { startClaude } from '../../utils/claude-code.ts';
import { cleanUpUnits, loopUnit, specRepo, units } from '../../utils/systemd.ts';
import { wiremockEnv, wiremockRequests } from '../../utils/wiremock.ts';
import { gitRepo } from '../../utils/repos.ts';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

// tf's mod next to a build whose `tf state` never answers.
const silentTf = () => {
  const pkg = mkdtempSync(path.join(tmpdir(), 'tf-silent-'));
  cpSync(mod, path.join(pkg, 'mod'), { recursive: true });
  mkdirSync(path.join(pkg, 'dist'));
  writeFileSync(path.join(pkg, 'dist/cli.js'), 'setInterval(() => undefined, 1000);\n');
  return path.join(pkg, 'mod');
};

/**
 * With a `tf state` that never answers, the loop's unit still starts. Waiting on state first left a stopped loop stopped
 * (#724).
 */
test("It starts tf's loop without waiting on tf's state", async ({ terminal }) => {
  const { log } = await wiremockRequests();
  const repo = specRepo();
  cleanUpUnits(repo);
  startClaude(terminal, gitRepo(repo), silentTf(), wiremockEnv('pr-pane/recent', log, 'gho_mod'), { cols: 160 });
  await expect.poll(() => units(repo), { timeout: 15_000 }).toContain(loopUnit(repo));
});
