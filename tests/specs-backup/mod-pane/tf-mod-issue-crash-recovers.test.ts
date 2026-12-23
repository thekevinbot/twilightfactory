/** The issue view recovers from a tf crash without Kevin reopening it (#734). */
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';
import { startClaude } from '../../utils/claude-code.ts';
import { wiremockEnv, wiremockRequests } from '../../utils/wiremock.ts';
import { gitRepo } from '../../utils/repos.ts';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));
const realCli = path.join(path.dirname(mod), 'dist/cli.js');

// tf's mod next to a build whose `tf issue` crashes while `rebuilding` exists, as tf did mid-rebuild (#734).
const tfRebuilding = () => {
  const pkg = mkdtempSync(path.join(tmpdir(), 'tf-issue-rebuild-'));
  const rebuilding = path.join(pkg, 'rebuilding');
  writeFileSync(rebuilding, '');
  cpSync(mod, path.join(pkg, 'mod'), { recursive: true });
  mkdirSync(path.join(pkg, 'dist'));
  writeFileSync(
    path.join(pkg, 'dist/cli.js'),
    `import { existsSync } from 'node:fs';\nif (process.argv[2] === 'issue' && existsSync(${JSON.stringify(rebuilding)})) { throw new Error('boom mid-rebuild'); }\nimport(${JSON.stringify(realCli)});\n`,
  );
  return { mod: path.join(pkg, 'mod'), rebuilt: () => rmSync(rebuilding) };
};

/**
 * tf crashed mid-rebuild and the view kept the crash after tf came back; it must read the issue again on its own
 * (#734).
 */
test('An issue view that shows a tf crash reads the issue again once tf answers', async ({ terminal }) => {
  const { log } = await wiremockRequests();
  const tf = tfRebuilding();
  const env = { ...wiremockEnv('claude-code/issue-view', log, 'gho_mod'), TF_REFRESH_MS: '500' };
  const term = startClaude(terminal, await gitRepo(), tf.mod, env, { cols: 160 });
  await expectTerminal(term.getByText(/Claude Code v\d/)).toBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText(/#91 /)).toBeVisible({ timeout: 15_000 });
  term.write('\x18');
  term.write('\t');
  await expectTerminal(term.getByText('x close')).toBeVisible({ timeout: 15_000 });
  term.write('\r');
  await expectTerminal(term.getByText('tf crashed')).toBeVisible({ timeout: 15_000 });
  tf.rebuilt();
  await expectTerminal(term.getByText('Last line of the body')).toBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText('tf crashed')).notToBeVisible();
});
