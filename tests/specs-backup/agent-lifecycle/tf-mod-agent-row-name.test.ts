/** How a tf agent is named in Claude Code's own agent list (#1719). */
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';
import { expect } from 'vitest';
import { startClaude } from '../../utils/claude-code.ts';
import { wiremockEnv, wiremockRequests } from '../../utils/wiremock.ts';
import { gitRepo } from '../../utils/repos.ts';
import { loopJournal, specRepo } from '../../utils/systemd.ts';
import { startLoop } from '../../utils/tf.ts';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

/**
 * Claude Code's agent list showed every tf agent by its type, `tf:tf-worker`, so nothing said which issue it was on.
 * The fixture's model never answers the agent, so it is still in the list while the spec looks (#1719, #2046).
 */
test("An agent tf starts on an issue shows in Claude Code's agent list as issue #N, not tf:tf-worker", async ({ terminal }) => {
  const { log } = await wiremockRequests();
  const repo = specRepo();
  const cwd = await gitRepo(repo);
  const journal = loopJournal(repo);
  const env = startLoop(cwd, { ...wiremockEnv('tf-mod/agent-shown-at-once', log, 'gho_mod', repo), CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' });
  mkdirSync(path.join(cwd, '.claude'), { recursive: true });
  writeFileSync(path.join(cwd, '.claude/settings.json'), JSON.stringify({ permissions: { defaultMode: 'default', allow: [] } }));
  const term = startClaude(terminal, cwd, mod, env, { cols: 160 });
  await expectTerminal(term.getByText(/#91 Open and in review/)).toBeVisible({ timeout: 20_000 });
  const dir = path.join(cwd, '.worktrees/issue-91');
  execFileSync('git', ['worktree', 'add', '-q', dir, '-b', 'issue-91', 'origin/main'], { cwd });
  const stateFile = path.join(dir, '.state/agent/agent.json');
  mkdirSync(path.dirname(stateFile), { recursive: true });
  writeFileSync(stateFile, JSON.stringify({ state: 'not-started', tries: 1 }));

  await journal.write(`agent: start ${JSON.stringify({ kind: 'issue', number: 91, dir, stateFile })}`);
  // The row under the prompt, with its time and tokens columns.
  await expectTerminal(term.getByText(/◯ .*issue #91.*tokens/)).toBeVisible({ timeout: 20_000 });
  await expect.poll(() => term.getByText(/◯ issue #91 .*tokens/).cells.length > 0, { timeout: 5000 }).toBe(true);
  expect(term.getByText('tf-worker').cells).toEqual([]);
}, 90_000);
