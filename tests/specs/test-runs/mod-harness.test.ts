/**
 * The harness that runs a pinned Claude Code with a mod and no network, which every spec in this folder builds on (#541).
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';
import { expect } from 'vitest';
import { startClaude } from '../../utils/claude-code.ts';
import { wiremockEnv, wiremockRequests, requestLog } from '../../utils/wiremock.ts';

const mod = fileURLToPath(new URL('../../fixtures/claude-code/mod', import.meta.url));

// No fixture answers Anthropic's hosts, so the proxy refuses every request Claude Code makes.
const start = async (terminal: Parameters<typeof startClaude>[0]) => {
  const { log } = await wiremockRequests();
  const term = startClaude(terminal, mkdtempSync(path.join(tmpdir(), 'tf-claude-cwd-')), mod, wiremockEnv('claude-code', log));
  await expectTerminal(term.getByText(/Claude Code v\d/)).toBeVisible({ timeout: 15_000 });
  return { term, log };
};

/** Claude Code reaches its prompt offline, so specs never need a login or Anthropic's hosts. */
test('It starts the pinned Claude Code at its prompt with no login and no network', async ({ terminal }) => {
  const { term } = await start(terminal);
  term.write('typed at the prompt');
  await expectTerminal(term.getByText('typed at the prompt')).toBeVisible();
});

/** A mod's slash command draws its pane locally, so pane specs cost no model requests. */
test("It opens a mod's pane from the mod's command without calling the model", async ({ terminal }) => {
  const { term, log } = await start(terminal);
  term.submit('/tf-spike');
  await expectTerminal(term.getByText('spike pane opened')).toBeVisible();
  await expectTerminal(term.getByText('#541 drawn by the mod')).toBeVisible();
  expect(requestLog(log).filter(request => request.url.includes('/v1/messages'))).toEqual([]);
});
