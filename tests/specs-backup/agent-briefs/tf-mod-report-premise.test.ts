/**
 * Every issue agent's report reaches the main session with a reminder to check its premise first (#1244). An agent's
 * report is a claim, not a fact.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';
import { expect } from 'vitest';
import { startClaude } from '../../utils/claude-code.ts';
import { wiremockEnv, wiremockRequests, requestLog } from '../../utils/wiremock.ts';
import { gitRepo } from '../../utils/repos.ts';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

/**
 * The fake model starts a general-purpose agent described as `issue #91`, which reports in plain text and ends. The
 * relayed report must carry the premise check.
 */
test("The mod adds a premise check to an issue agent's report", async ({ terminal }) => {
  const { log } = await wiremockRequests();
  const cwd = await gitRepo();
  mkdirSync(path.join(cwd, '.claude'));
  writeFileSync(path.join(cwd, '.claude/settings.json'), JSON.stringify({ permissions: { defaultMode: 'default', allow: ['Agent'] } }));
  const env = { ...wiremockEnv('tf-mod/issue-agent-report', log, 'gho_mod'), CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' };
  const term = startClaude(terminal, cwd, mod, env, { cols: 160 });
  await expectTerminal(term.getByText(/#91 /)).toBeVisible({ timeout: 15_000 });
  term.submit('start an agent on 91');
  const relayed = () => requestLog(log).filter(({ url, body }) => url.includes('/v1/messages') && body.includes('Issue #91 is already done.'));
  await expect.poll(() => relayed().length, { timeout: 30_000 }).toBeGreaterThan(0);
  expect(relayed().some(({ body }) => body.includes("check its premise against Kevin's decisions"))).toBe(true);
}, 60_000);
