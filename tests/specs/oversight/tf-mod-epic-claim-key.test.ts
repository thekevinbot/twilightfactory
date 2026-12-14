/** The a key on an epic's row claims the epic (#1134). */
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';
import { expect } from 'vitest';
import { startClaude } from '../../utils/claude-code.ts';
import { wiremockEnv, wiremockRequests, requestLog } from '../../utils/wiremock.ts';
import { gitRepo } from '../../utils/repos.ts';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

const claims = (log: string, issue: number) =>
  requestLog(log).some(({ method, url, body }) => method === 'POST' && url.endsWith(`/issues/${issue}/labels`) && body.includes('"claim"'));

/**
 * The pr-pane/epics fixture has open epic #120 with sub-issues. a on its row claims the epic, and tf runs its sub-
 * issues (#1134).
 */
test.skip("a on an epic's row adds claim to the epic", async ({ terminal }) => {
  const { log } = await wiremockRequests();
  const term = startClaude(terminal, await gitRepo(), mod, { ...wiremockEnv('pr-pane/epics', log, 'gho_epics') }, { cols: 160 });
  await expectTerminal(term.getByText(/#120 Nest the pane/)).toBeVisible({ timeout: 15_000 });
  term.write('\x18');
  term.write('\t');
  await expectTerminal(term.getByText('a start an agent')).toBeVisible({ timeout: 15_000 });
  term.write('a');
  await expect.poll(() => claims(log, 120), { timeout: 15_000 }).toBe(true);
}, 60_000);
