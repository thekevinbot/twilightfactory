/**
 * The a key starts its agent as a tf-worker, with tf's brief and guard (#1187).
 */
import { cpSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';
import { expect } from 'vitest';
import { startClaude } from '../../utils/claude-code.ts';
import { wiremockEnv, wiremockRequests } from '../../utils/wiremock.ts';
import { gitRepo } from '../../utils/repos.ts';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));
const root = fileURLToPath(new URL('../../../', import.meta.url));

/** The agent a started ran as general-purpose, so it never got tf-worker's brief or its guard (#1187). */
test("a on an issue's row starts the agent as a tf-worker", async ({ terminal }) => {
  const { log, next } = await wiremockRequests();
  const cwd = await gitRepo();
  cpSync(path.join(root, '.claude/hooks'), path.join(cwd, '.claude/hooks'), { recursive: true });
  const env = { ...wiremockEnv('claude-code/issue-view', log, 'gho_mod'), CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' };
  const term = startClaude(terminal, cwd, mod, env, { cols: 160 });
  await expectTerminal(term.getByText(/#91 /)).toBeVisible({ timeout: 15_000 });
  term.write('\x18');
  term.write('\t');
  await expectTerminal(term.getByText('a start an agent')).toBeVisible({ timeout: 15_000 });
  term.write('a');
  const request = await next(({ url, body }) => url.includes('/v1/messages') && body.includes('Work on issue #91'));
  expect(request.body).toContain("You are one of twilight factory's (tf's) agents.");
}, 60_000);
