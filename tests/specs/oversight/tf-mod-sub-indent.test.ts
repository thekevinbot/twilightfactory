/** Sub-issue rows under one epic line up in one column, however narrow the pane (#2163). */
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';
import { expect, vi } from 'vitest';
import { screenText } from '../../utils/pane.ts';
import { wiremockEnv, wiremockRequests } from '../../utils/wiremock.ts';
import { gitRepo } from '../../utils/repos.ts';
import { systemdEnv } from '../../utils/user-manager.ts';
import { startClaude } from '../../utils/claude-code.ts';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

/**
 * A title too long for the pane cuts short, and the gap before a sub-issue's number used to shrink with it on some rows
 * and not others, so rows under one epic started a column apart. Each sub-issue's number sits the indent's two cells
 * right of its epic's (#2163). 38 columns is narrow enough that the long titles in the fixture cut short, and too
 * narrow for Claude Code to seat the pane unasked, so /twilightfactory opens it.
 */
test("A narrow pane keeps every sub-issue's number two cells right of its epic's", async ({ terminal }) => {
  const { log } = await wiremockRequests();
  const term = startClaude(terminal, await gitRepo(), mod, { ...systemdEnv(), ...wiremockEnv('claude-code/sub-indent-long', log, 'gho_epics') }, { cols: 38 });
  await expectTerminal(term.getByText(/Claude Code v\d/)).toBeVisible({ timeout: 15_000 });
  term.submit('/twilightfactory');
  await expectTerminal(term.getByText('#120')).toBeVisible({ timeout: 15_000 });
  // Up walks the ring from the prompt into the list, which ends with the plain issue under the epic.
  await vi.waitFor(
    async () => {
      const ringed = await expectTerminal(term.getByText('#120'))
        .toHaveStyle({ reverse: true }, { timeout: 100 })
        .then(
          () => true,
          () => false,
        );
      if (!ringed) {
        term.write('\x1b[A');
        throw new Error('#120 does not hold the ring');
      }
    },
    { timeout: 15_000, interval: 1000 },
  );
  term.write('e');
  await expectTerminal(term.getByText('#122')).toBeVisible();
  const [epic] = term.getByText('#120').cells;
  const screen = screenText(term);
  expect({ child: term.getByText('#121').cells[0]?.col, screen }).toEqual({ child: (epic?.col ?? -9) + 2, screen });
  expect({ child: term.getByText('#122').cells[0]?.col, screen }).toEqual({ child: (epic?.col ?? -9) + 2, screen });
}, 60_000);
