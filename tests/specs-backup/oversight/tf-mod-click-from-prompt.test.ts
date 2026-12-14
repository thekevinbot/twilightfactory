/** A click on the pane works while the prompt holds the keys (#918). */
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';
import { expect } from 'vitest';
import { startClaude } from '../../utils/claude-code.ts';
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

type Term = ReturnType<typeof startClaude>;

// A plain left click, press then release, on the first cell of `text`.
const click = (term: Term, text: string) => {
  const [{ row, col }] = term.getByText(text).cells;
  term.write(`\x1b[<0;${col + 1};${row + 1}M`);
  term.write(`\x1b[<0;${col + 1};${row + 1}m`);
};

/**
 * The prompt has the keys when Claude Code starts, so a first click must ring the row, not only hand the keys over.
 * The fixture lists epic #120 first and plain issue #90 last; clicks are reported only in fullscreen (#918).
 */
test('One click on an issue row while the prompt has the keys puts the ring on it', async ({ terminal }) => {
  const { log } = await wiremockRequests();
  const env = { ...wiremockEnv('pr-pane/epics', log, 'gho_epics'), CLAUDE_CODE_NO_FLICKER: '1' };
  const term = startClaude(terminal, await gitRepo(), mod, env, { cols: 160 });
  await expectTerminal(term.getByText(/Claude Code v\d/)).toBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText('#90 A plain issue')).toBeVisible({ timeout: 15_000 });
  await clickUntil(
    () => click(term, '#90 A plain issue'),
    timeout => expectTerminal(term.getByText('#90 A plain issue')).toHaveStyle({ reverse: true }, { timeout }),
  );
  expect(term.getByText('Esc back').cells).toEqual([]);
});
