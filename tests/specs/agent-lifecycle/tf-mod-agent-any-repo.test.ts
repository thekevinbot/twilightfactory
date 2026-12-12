/**
 * The a key starts an agent in any repository, not only in twilightfactory (#1330).
 */
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';
import { expect } from 'vitest';
import { startClaude } from '../../utils/claude-code.ts';
import { wiremockEnv, wiremockRequests } from '../../utils/wiremock.ts';
import { gitRepo } from '../../utils/repos.ts';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

/**
 * The tf-worker agent type lived only in twilightfactory's .claude/agents, so in any other repository `a` started
 * nothing. The mod brings the agent type itself (#1330).
 */
test('a starts a tf-worker in a repository with no agent types of its own', async ({ terminal }) => {
  const { log, next } = await wiremockRequests();
  const cwd = await gitRepo();
  const env = { ...wiremockEnv('claude-code/issue-view', log, 'gho_mod'), CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' };
  const term = startClaude(terminal, cwd, mod, env, { cols: 160 });
  await expectTerminal(term.getByText(/#91 /)).toBeVisible({ timeout: 15_000 });
  term.write('\x18');
  term.write('\t');
  await expectTerminal(term.getByText('a start an agent')).toBeVisible({ timeout: 15_000 });
  term.write('a');
  await expectTerminal(term.getByText(/tf: (?:no )?agent on #91/)).toBeVisible({ timeout: 15_000 });
  expect(term.getByText('tf: no agent on #91').cells.length, 'the pane says no agent started').toBe(0);
  const request = await next(({ url, body }) => url.includes('/v1/messages') && body.includes('Work on issue #91'));
  expect(request.body).toContain("You are one of twilight factory's (tf's) agents.");
}, 60_000);
