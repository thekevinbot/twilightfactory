/** The issue view shows the issue's agent and opens its session (#592). */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';
import { expect } from 'vitest';
import { startClaude } from '../../utils/claude-code.ts';
import { opens } from '../../utils/pane.ts';
import { wiremockEnv, wiremockRequests } from '../../utils/wiremock.ts';
import { gitRepo } from '../../utils/repos.ts';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

/**
 * The fake model starts a background agent described as `issue #91`, and never answers a later request, the agent's or
 * main's, so the agent is still running while the spec looks at it (#592). A shell command there would need Claude
 * Code's permission check, which asks when its 50 ms parse runs out on a loaded runner, and the spec's Enter then
 * answers that question instead of opening the agent (#2039).
 */
test("It shows the issue's agent in the issue view and opens its session on Enter", async ({ terminal }) => {
  const { log } = await wiremockRequests();
  const cwd = await gitRepo();
  mkdirSync(path.join(cwd, '.claude'));
  writeFileSync(path.join(cwd, '.claude/settings.json'), JSON.stringify({ permissions: { defaultMode: 'default', allow: ['Agent'] } }));
  // No title request, which would take the fixture's first answer.
  const env = { ...wiremockEnv('tf-mod/issue-agent', log, 'gho_mod'), CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' };
  const term = startClaude(terminal, cwd, mod, env, { cols: 160 });
  await expectTerminal(term.getByText(/#91 /)).toBeVisible({ timeout: 15_000 });
  term.submit('start an agent on 91');
  await expectTerminal(term.getByText('Backgrounded agent')).toBeVisible({ timeout: 15_000 });
  term.write('\x18');
  term.write('\t');
  await expectTerminal(term.getByText('x close')).toBeVisible({ timeout: 15_000 });
  await opens(term, 91);
  await expectTerminal(term.getByText('agent · running')).toBeVisible({ timeout: 15_000 });
  // An agent already at work leaves nothing to start, so the ring opens on the agent's row, and Enter opens it (#938).
  expect(term.getByText('start agent').cells).toEqual([]);
  term.write('\r');
  await expectTerminal(term.getByText('Message @general-purpose')).toBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText('Work on issue #91.')).toBeVisible();
});
