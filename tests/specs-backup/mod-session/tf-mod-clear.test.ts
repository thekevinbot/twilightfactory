/** The pane refills from tf after /clear resets the mod's state (#927). */
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';
import { expect } from 'vitest';
import { startClaude } from '../../utils/claude-code.ts';
import { wiremockEnv, wiremockRequests } from '../../utils/wiremock.ts';
import { gitRepo } from '../../utils/repos.ts';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));
const realCli = path.join(path.dirname(mod), 'dist/cli.js');

// The real tf, which first logs each `tf pane` the pane runs.
const tfLoggingState = () => {
  const pkg = mkdtempSync(path.join(tmpdir(), 'tf-clear-'));
  cpSync(mod, path.join(pkg, 'mod'), { recursive: true });
  mkdirSync(path.join(pkg, 'dist'));
  const asked = path.join(pkg, 'asked');
  writeFileSync(
    path.join(pkg, 'dist/cli.js'),
    `import { appendFileSync } from 'node:fs';\nif (process.argv[2] === 'pane') { appendFileSync(${JSON.stringify(asked)}, 'state\\n'); }\nimport(${JSON.stringify(realCli)});\n`,
  );
  const stateReads = () => (existsSync(asked) ? readFileSync(asked, 'utf8').split('\n').filter(Boolean).length : 0);
  return { mod: path.join(pkg, 'mod'), stateReads };
};

/**
 * /clear starts a new session with the mod's state reset, and raises no session.start (#927). The pane's state comes
 * from the loop with no GitHub read of its own (#1391), so it asks tf for its state again (#1714).
 */
test('After /clear the pane asks tf for its state again and shows main and the issues, with no change on GitHub', async ({ terminal }) => {
  const { log } = await wiremockRequests();
  const tf = tfLoggingState();
  const env = { ...wiremockEnv('pr-pane/fading', log, 'gho_mod'), TF_REFRESH_MS: '300' };
  const term = startClaude(terminal, await gitRepo(), tf.mod, env, { cols: 160 });
  await expectTerminal(term.getByText(/#41 Merges second/)).toBeVisible({ timeout: 15_000 });
  const reads = tf.stateReads();
  term.write('/clear');
  await expectTerminal(term.getByText('/clear')).toBeVisible();
  term.write('\r');
  await expect.poll(() => tf.stateReads(), { timeout: 15_000 }).toBeGreaterThan(reads);
  await expectTerminal(term.getByText(/#41 Merges second/)).toBeVisible({ timeout: 15_000 });
  expect(term.getByText('checking').cells).toEqual([]);
}, 60_000);
