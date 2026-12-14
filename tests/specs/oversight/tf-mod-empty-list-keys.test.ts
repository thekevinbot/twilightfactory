/** Arrow keys on the pane when there are no open issues (#1081). */
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';
import { startClaude } from '../../utils/claude-code.ts';
import { loopUnit, modTicks } from '../../utils/systemd.ts';
import { wiremockEnv, wiremockRequests } from '../../utils/wiremock.ts';
import { gitRepo } from '../../utils/repos.ts';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

const STATUS = 'tests running (plain)';

const start = async (terminal: Parameters<typeof startClaude>[0]) => {
  const { log } = await wiremockRequests();
  const env = { ...wiremockEnv('claude-code/empty-list', log, 'gho_mod'), TF_REFRESH_MS: '300' };
  const term = startClaude(terminal, await gitRepo(), mod, env, { cols: 160 });
  await expectTerminal(term.getByText(/tests running \(plain\).*release/)).toBeVisible({ timeout: 15_000 });
  return { term };
};

/** With no open issues, Up from the prompt did nothing, so the pane could not be reached by keys (#1081). */
test('With an empty list, Up from the prompt rings the status', async ({ terminal }) => {
  const { term } = await start(terminal);
  term.write('\x1b[A');
  await expectTerminal(term.getByText(STATUS)).toHaveStyle({ reverse: true });
}, 60_000);

/** With no list below, Down on the status walked the row left to right, which made Down act like Right (#1081). */
test('With an empty list, Down on the status leaves the ring there', async ({ terminal }) => {
  const { term } = await start(terminal);
  // With no row to ring, Tab gives the pane the keys and the first Down rings the status.
  term.write('\x18');
  term.write('\t');
  term.write('\x1b[B');
  await expectTerminal(term.getByText(STATUS)).toHaveStyle({ reverse: true });
  term.write('\x1b[B');
  // The ring staying put draws nothing new to wait on, so wait for three more ticks of the mod's clock past the key.
  await modTicks(loopUnit('thekevinscott/twilightfactory'), 3);
  await expectTerminal(term.getByText(STATUS)).toHaveStyle({ reverse: true });
}, 60_000);
