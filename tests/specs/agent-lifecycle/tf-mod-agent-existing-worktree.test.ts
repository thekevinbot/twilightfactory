/**
 * Starting an agent reuses an issue's worktree left by an earlier start (#941).
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';
import { startClaude } from '../../utils/claude-code.ts';
import { wiremockEnv, wiremockRequests } from '../../utils/wiremock.ts';
import { gitRepo } from '../../utils/repos.ts';
import { opens } from '../../utils/pane.ts';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

/** An earlier start left .worktrees/issue-91 and branch issue-91 behind, with no agent in it; the new agent starts there instead of failing (#941). */
test('Starting an agent on an issue whose worktree already exists starts it there', async ({ terminal }) => {
  const { log } = await wiremockRequests();
  const cwd = await gitRepo();
  execFileSync('git', ['worktree', 'add', '-q', path.join(cwd, '.worktrees/issue-91'), '-b', 'issue-91', 'origin/main'], { cwd, stdio: 'ignore' });
  const env = { ...wiremockEnv('claude-code/issue-view', log, 'gho_mod'), CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' };
  const term = startClaude(terminal, cwd, mod, env, { cols: 160 });
  await expectTerminal(term.getByText(/#91 /)).toBeVisible({ timeout: 15_000 });
  term.write('\x18');
  term.write('\t');
  await expectTerminal(term.getByText('a start an agent')).toBeVisible({ timeout: 15_000 });
  await opens(term, 91);
  await expectTerminal(term.getByText('start agent')).toBeVisible({ timeout: 15_000 });
  term.write('a');
  await expectTerminal(term.getByText(/tf: (?:no )?agent on #91/)).toBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText('tf: agent on #91')).toBeVisible();
}, 60_000);
