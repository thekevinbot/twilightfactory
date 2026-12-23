/** The d key asks the session to explain a question tf put to Kevin (#1167). */
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';
import { expect } from 'vitest';
import { startClaude } from '../../utils/claude-code.ts';
import { wiremockEnv, wiremockRequests, requestLog } from '../../utils/wiremock.ts';
import { gitRepo } from '../../utils/repos.ts';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

const BAR = 'd discuss';

const ROW_90 = '#90 Open since last week';

// Down until the ring reaches #90, wherever the pane sorts it. One Down at a time, each after the ring had time to land:
// on a loaded runner a second Down sent before the first moved the ring went past #90, off the list's last row and onto
// the prompt (#3305). The prompt d sends names the row, so the ring only has to get there.
const ringRow90 = async (term: ReturnType<typeof startClaude>) => {
  for (let step = 0; step < 8; step += 1) {
    try {
      await expectTerminal(term.getByText(ROW_90)).toHaveStyle({ reverse: true }, { timeout: 3000 });
      return;
    } catch {
      term.write('\x1b[B');
    }
  }
  await expectTerminal(term.getByText(ROW_90)).toHaveStyle({ reverse: true });
};

/**
 * tf asked Kevin on #90, whose agent's worktree is there with no agent in it. The prompt carries links so the session
 * can explain the question in place (#1167). A failing issue's fixer never asks (#1481).
 */
test('d on a row where tf asked Kevin sends the session a prompt to explain the question, with links', async ({ terminal }) => {
  const { log } = await wiremockRequests();
  const cwd = await gitRepo();
  execFileSync('git', ['worktree', 'add', '-q', '-b', 'issue-90', '.worktrees/issue-90'], { cwd, stdio: 'ignore' });
  const term = startClaude(terminal, cwd, mod, { ...wiremockEnv('tf-mod/needs-kevin', log, 'gho_mod') }, { cols: 160 });
  await expectTerminal(term.getByText(/#90 /)).toBeVisible({ timeout: 15_000 });
  term.write('\x18');
  term.write('\t');
  await expectTerminal(term.getByText('x close')).toBeVisible({ timeout: 15_000 });
  await ringRow90(term);
  await expectTerminal(term.getByText(BAR)).toBeVisible();
  term.write('d');
  const discussed = () =>
    requestLog(log).some(
      ({ url, body }) => url.includes('/v1/messages') && body.includes('#90') && body.includes('https://github.com/thekevinscott/twilightfactory/issues/90'),
    );
  await expect.poll(discussed, { timeout: 15_000 }).toBe(true);
}, 60_000);

/** #91 has an open pull request and no question on it, so d has nothing to discuss there (#1167). */
test('It leaves d off the bar for a row where nobody is asking a question', async ({ terminal }) => {
  const { log } = await wiremockRequests();
  const term = startClaude(terminal, await gitRepo(), mod, { ...wiremockEnv('claude-code/issue-view-open-pr', log, 'gho_mod') }, { cols: 160 });
  await expectTerminal(term.getByText(/#91 /)).toBeVisible({ timeout: 15_000 });
  term.write('\x18');
  term.write('\t');
  await expectTerminal(term.getByText('x close')).toBeVisible({ timeout: 15_000 });
  expect(term.getByText(BAR).cells).toEqual([]);
}, 60_000);
