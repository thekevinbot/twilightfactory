/** How the issue view shows a tf crash (#704). */
import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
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

// tf's mod next to a build whose `tf issue` crashes, with Node's version as its last stderr line (#704).
const tfCrashingOnIssue = () => {
  const pkg = mkdtempSync(path.join(tmpdir(), 'tf-issue-crash-'));
  cpSync(mod, path.join(pkg, 'mod'), { recursive: true });
  mkdirSync(path.join(pkg, 'dist'));
  writeFileSync(path.join(pkg, 'dist/cli.js'), `if (process.argv[2] === 'issue') { throw new Error('boom on issue'); }\nimport(${JSON.stringify(realCli)});\n`);
  return path.join(pkg, 'mod');
};

/** The view keeps a fixed label; the raw error and Node's version line are noise in its place (#704). */
test("It shows a tf crash in the issue view as 'tf crashed', not its error or Node's version", async ({ terminal }) => {
  const { log } = await wiremockRequests();
  const env = { ...wiremockEnv('claude-code/issue-view', log, 'gho_mod') };
  const term = startClaude(terminal, await gitRepo(), tfCrashingOnIssue(), env, { cols: 160 });
  await expectTerminal(term.getByText(/Claude Code v\d/)).toBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText(/#91 /)).toBeVisible({ timeout: 15_000 });
  term.write('\x18');
  term.write('\t');
  await expectTerminal(term.getByText('x close')).toBeVisible({ timeout: 15_000 });
  term.write('\r');
  await expectTerminal(term.getByText('tf crashed')).toBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText('boom on issue')).notToBeVisible();
  await expectTerminal(term.getByText('Node.js v')).notToBeVisible();
});
