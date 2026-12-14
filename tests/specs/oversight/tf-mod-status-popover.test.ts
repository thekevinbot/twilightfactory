/**
 * The status row's menu opens as a popover over the list instead of pushing it down (#950).
 */
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';
import { expect } from 'vitest';
import { startClaude } from '../../utils/claude-code.ts';
import { loopUnit, modTicks } from '../../utils/systemd.ts';
import { wiremockEnv, wiremockRequests } from '../../utils/wiremock.ts';
import { gitRepo } from '../../utils/repos.ts';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

// A key sent as the ring lands can be dropped, so it is pressed again until the ring reaches `to` (#3718).
const press = async (term: ReturnType<typeof startClaude>, key: string, to: RegExp) => {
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

const rowOf = (term: ReturnType<typeof startClaude>, text: string | RegExp) => term.getByText(text).cells[0]?.row;

/** The #90 row keeps its row when the menu opens, so the list doesn't jump under Kevin's eyes. */
test('The status row menu opens as a popover over the list, and the rows under it stay where they are', async ({ terminal }) => {
  const { log } = await wiremockRequests();
  const env = { ...wiremockEnv('pr-pane/status-menu', log, 'gho_mod'), TF_REFRESH_MS: '300' };
  const term = startClaude(terminal, await gitRepo(), mod, env, { cols: 160 });
  await expectTerminal(term.getByText(/#90 /)).toBeVisible({ timeout: 15_000 });
  term.write('\x18');
  term.write('\t');
  await expectTerminal(term.getByText('#91 Open and in review')).toHaveStyle({ reverse: true });
  // The status line under the prompt repeats the status, so only the pane's row, the one with the buttons, counts.
  await press(term, '\x1b[A', /tests running \(plain\)(?= +review)/);
  const before = rowOf(term, 'last week');
  term.write('\r');
  await expectTerminal(term.getByText('plain run')).toBeVisible();
  // Two more clock ticks: the mod has moved on past the open, so a resize it asked for has drawn.
  await modTicks(loopUnit('thekevinscott/twilightfactory'), 2);
  expect(rowOf(term, 'last week')).toBe(before);
});
