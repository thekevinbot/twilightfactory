/**
 * Opening the status row's menu puts the focus ring on its first item, so the keyboard works in it at once (#951).
 */
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { test, type TerminalFactory } from 'curtaincall-cli/vitest';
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

// The status line under the prompt repeats the status, so only the pane's row, the first, counts.
const statusCell = (term: Term) => term.getByText('tests running (plain)').cells[0];

// A key sent as the ring lands can be dropped, so it is pressed again until the ring reaches `to` (#3718).
const press = async (term: Term, key: string, to: RegExp) => {
  for (let tries = 0; tries < 3; tries += 1) {
    term.write(key);
    const moved = await expectTerminal(term.getByText(to))
      .toHaveStyle({ reverse: true }, { timeout: 5000 })
      .then(
        () => true,
        () => false,
      );
    if (moved) {
      return;
    }
  }
  await expectTerminal(term.getByText(to)).toHaveStyle({ reverse: true });
};

// The pr-pane/status-menu fixture: its last run is in progress, so the status row reads tests running (plain).
const start = async (terminal: TerminalFactory, env: Record<string, string> = {}) => {
  const { log } = await wiremockRequests();
  const term = startClaude(terminal, await gitRepo(), mod, { ...wiremockEnv('pr-pane/status-menu', log, 'gho_mod'), ...env }, { cols: 160 });
  await expectTerminal(term.getByText(/#91 /)).toBeVisible({ timeout: 15_000 });
  return term;
};

/** The pr-pane/status-menu fixture's last run is in progress, so the status row reads tests running (plain). */
test('Enter on the status row opens its menu with the ring on its first item', async ({ terminal }) => {
  const term = await start(terminal);
  term.write('\x18');
  term.write('\t');
  await expectTerminal(term.getByText('#91 Open and in review')).toHaveStyle({ reverse: true });
  await press(term, '\x1b[A', /tests running \(plain\)(?= +review)/);
  term.write('\r');
  await expectTerminal(term.getByText('plain run')).toBeVisible();
  await expectTerminal(term.getByText('plain run')).toHaveStyle({ reverse: true });
});

/**
 * Claude Code reports clicks only in fullscreen. The prompt keeps the keys, as it has them when Claude Code starts, and
 * the click must still hand the ring to the menu (#918).
 */
test('A click on the status row while the prompt has the keys opens its menu with the ring on its first item', async ({ terminal }) => {
  const term = await start(terminal, { CLAUDE_CODE_NO_FLICKER: '1' });
  await expectTerminal(term.getByText(/Claude Code v\d/)).toBeVisible({ timeout: 15_000 });
  await clickUntil(
    () => {
      const { row, col } = statusCell(term) ?? { row: 0, col: 0 };
      if (term.getByText('plain run').cells.length === 0) {
        term.write(`\x1b[<0;${col + 1};${row + 1}M`);
        term.write(`\x1b[<0;${col + 1};${row + 1}m`);
      }
    },
    timeout => expectTerminal(term.getByText('plain run')).toBeVisible({ timeout }),
  );
  await expectTerminal(term.getByText('plain run')).toHaveStyle({ reverse: true });
});
