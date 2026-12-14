/**
 * A spec file can start Claude Code with tf's mod once, before its tests, and run every test against that one session
 * (#2933). Claude Code takes about 1.5 s to start, so a file that starts it per test pays that on every test. The
 * session's loop must outlive each test, or the second test finds a mod with no loop to answer it.
 */
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal, type Terminal } from 'curtaincall-cli';
import { createTerminalFactory } from 'curtaincall-cli/vitest';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { startClaude } from '../../utils/claude-code.ts';
import { gitRepo } from '../../utils/repos.ts';
import { loopUnit, modTicks } from '../../utils/systemd.ts';
import { wiremockEnv, wiremockRequests } from '../../utils/wiremock.ts';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

const terminals: Terminal[] = [];
let term: ReturnType<typeof startClaude>;
let log: string;

beforeAll(async () => {
  ({ log } = await wiremockRequests());
  term = startClaude(createTerminalFactory(terminals), gitRepo(), mod, wiremockEnv('pr-pane/recent', log, 'gho_mod'));
  await expectTerminal(term.getByText(/Claude Code v\d/)).toBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText('tests running (plain)')).toBeVisible({ timeout: 15_000 });
}, 60_000);

afterAll(async () => {
  for (const terminal of terminals) {
    await terminal.kill();
  }
});

/** The first test finds the pane the session drew before it, with the loop's state in it. */
test.skip('A test runs against the Claude Code session its file started before it', async () => {
  await expectTerminal(term.getByText(/#91 /)).toBeVisible();
  expect(terminals).toHaveLength(1);
});

/** The next test finds the same session, and the mod still reads tf's state from the session's loop. */
test.skip("A later test finds the same session, and the session's loop still answers it", async () => {
  expect(terminals).toHaveLength(1);
  await modTicks(loopUnit('thekevinscott/twilightfactory'), 1);
  await expectTerminal(term.getByText(/#91 /)).toBeVisible();
  await expectTerminal(term.getByText('did not answer')).notToBeVisible();
});
