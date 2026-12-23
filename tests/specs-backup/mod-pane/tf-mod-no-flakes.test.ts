/**
 * The mod no longer has a /flakes command (#930).
 */
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';
import { expect } from 'vitest';
import { startClaude } from '../../utils/claude-code.ts';
import { wiremockEnv, wiremockRequests, requestLog } from '../../utils/wiremock.ts';
import { gitRepo } from '../../utils/repos.ts';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

/** Claude Code reports /flakes as unknown, and no request ever carries the old flake audit's prompt. */
test('The mod registers no /flakes command', async ({ terminal }) => {
  const { log } = await wiremockRequests();
  const env = { ...wiremockEnv('pr-pane/recent', log, 'gho_mod') };
  const term = startClaude(terminal, await gitRepo(), mod, env, { cols: 160 });
  await expectTerminal(term.getByText(/Claude Code v\d/)).toBeVisible({ timeout: 15_000 });
  term.submit('/flakes');
  await expectTerminal(term.getByText(/Unknown (?:skill|command): \/?flakes/)).toBeVisible({ timeout: 15_000 });
  expect(requestLog(log).filter(({ url, body }) => url.includes('/v1/messages') && String(body).includes('You audit this repository'))).toEqual([]);
}, 60_000);
