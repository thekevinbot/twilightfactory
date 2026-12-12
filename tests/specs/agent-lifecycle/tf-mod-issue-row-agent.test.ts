/** The a key starts an agent straight from the issue list (#569). */
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';
import { expect } from 'vitest';
import { startClaude } from '../../utils/claude-code.ts';
import { wiremockEnv, wiremockRequests } from '../../utils/wiremock.ts';
import { gitRepo } from '../../utils/repos.ts';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

/**
 * a works from the list without opening the issue, and the agent gets its own worktree so it never touches the main
 * checkout (#569).
 */
test('It starts an agent on the ringed issue row when a is pressed in the list, in a worktree of its own', async ({ terminal }) => {
  const { log, next } = await wiremockRequests();
  const cwd = await gitRepo();
  const term = startClaude(terminal, cwd, mod, { ...wiremockEnv('claude-code/issue-view', log, 'gho_mod') }, { cols: 160 });
  await expectTerminal(term.getByText(/#91 /)).toBeVisible({ timeout: 15_000 });
  term.write('\x18');
  term.write('\t');
  await expectTerminal(term.getByText('a start an agent')).toBeVisible({ timeout: 15_000 });
  term.write('a');
  const toAgent = ({ url, body: sent }: { url: string; body: string }) => url.includes('/v1/messages') && sent.includes('Work on issue #91');
  const { body } = await next(toAgent);
  expect(body).toContain('https://github.com/thekevinscott/twilightfactory/issues/91');
  expect(existsSync(path.join(cwd, '.worktrees/issue-91'))).toBe(true);
  // The list stays: a starts the agent without opening the issue.
  expect(term.getByText('start agent').cells).toEqual([]);
}, 60_000);
