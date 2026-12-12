/** The Esc back hint in the issue view works with the mouse (#874). */
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall';
import { test } from 'curtaincall/vitest';
import { expect } from 'vitest';
import { claudeVersion, clickable, startClaude } from '../../utils/claude-code.ts';
import { opens } from '../../utils/pane.ts';
import { proxyEnv, proxyRequests } from '../../utils/proxy.ts';
import { gitRepo } from '../../utils/repos.ts';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

/**
 * The hint looks like a control, so a click on it must act like Escape. Claude Code reports clicks to a mod only in
 * the fullscreen layout (#874).
 */
test('Clicking the Esc back hint in the issue view goes back to the list (#874)', async ({ terminal }) => {
  const { log } = await proxyRequests();
  const term = startClaude(terminal, {
    mod,
    env: { ...proxyEnv('claude-code/issue-view', log), GH_TOKEN: 'gho_mod', CLAUDE_CODE_NO_FLICKER: '1' },
    cols: 160,
    cwd: await gitRepo(),
  });
  await expectTerminal(term.getByText(`Claude Code v${claudeVersion}`)).toBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText(/#91 /)).toBeVisible({ timeout: 15_000 });
  term.write('\x18');
  term.write('\t');
  await expectTerminal(term.getByText('x close')).toBeVisible({ timeout: 15_000 });
  await opens(term, 91);
  await expectTerminal(term.getByText('Last line of the body')).toBeVisible({ timeout: 15_000 });
  await clickable(Date.now());
  term.getByText('Esc back').click();
  await expect.poll(() => term.getByText('Esc back').cells, { timeout: 15_000 }).toEqual([]);
  expect(term.getByText('Last line of the body').cells).toEqual([]);
  await expectTerminal(term.getByText(/#91 /)).toBeVisible();
});
