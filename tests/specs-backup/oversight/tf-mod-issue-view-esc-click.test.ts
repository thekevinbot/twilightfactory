/** The Esc back hint in the issue view works with the mouse (#874). */
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';
import { expect } from 'vitest';
import { startClaude } from '../../utils/claude-code.ts';
import { opens } from '../../utils/pane.ts';
import { wiremockEnv, wiremockRequests } from '../../utils/wiremock.ts';
import { gitRepo } from '../../utils/repos.ts';

// Claude Code ignores clicks for 300 ms after it mounts a view (its mountSettleMs), which shows on no screen, so the
// click goes again until it takes.
const clickUntil = async (clickOnce: () => void, took: (timeout?: number) => Promise<unknown>) => {
  for (let tries = 0; tries < 5; tries += 1) {
    clickOnce();
    if (
      await took(500).then(
        () => true,
        () => false,
      )
    ) {
      return;
    }
  }
  await took();
};

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

/**
 * The hint looks like a control, so a click on it must act like Escape. Claude Code reports clicks to a mod only in
 * the fullscreen layout (#874).
 */
test('Clicking the Esc back hint in the issue view goes back to the list (#874)', async ({ terminal }) => {
  const { log } = await wiremockRequests();
  const term = startClaude(
    terminal,
    await gitRepo(),
    mod,
    { ...wiremockEnv('claude-code/issue-view', log, 'gho_mod'), CLAUDE_CODE_NO_FLICKER: '1' },
    { cols: 160 },
  );
  await expectTerminal(term.getByText(/Claude Code v\d/)).toBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText(/#91 /)).toBeVisible({ timeout: 15_000 });
  term.write('\x18');
  term.write('\t');
  await expectTerminal(term.getByText('x close')).toBeVisible({ timeout: 15_000 });
  await opens(term, 91);
  await expectTerminal(term.getByText('Last line of the body')).toBeVisible({ timeout: 15_000 });
  await clickUntil(
    () => {
      if (term.getByText('Esc back').cells.length > 0) {
        term.getByText('Esc back').click();
      }
    },
    (timeout = 15_000) => expect.poll(() => term.getByText('Esc back').cells, { timeout }).toEqual([]),
  );
  expect(term.getByText('Last line of the body').cells).toEqual([]);
  await expectTerminal(term.getByText(/#91 /)).toBeVisible();
});
