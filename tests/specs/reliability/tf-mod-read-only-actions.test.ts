/**
 * What Kevin starts by hand from the pane or a command; a session that isn't the active one says so and writes nothing
 * (#625).
 */
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { type TerminalFactory, test } from 'curtaincall-cli/vitest';
import { expect } from 'vitest';
import { startClaude } from '../../utils/claude-code.ts';
import { gitRepo } from '../../utils/repos.ts';
import { olderSession } from '../../utils/systemd.ts';
import { requestLog, wiremockEnv, wiremockRequests } from '../../utils/wiremock.ts';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

// The fixed label for a refused write, not tf's own words (#835).
const REFUSED = 'read-only: another session is active';
const REPO = 'thekevinscott/twilightfactory';

// A session started while an older one of the repository runs, which the loop then refuses every write (#625).
const startBehindOlder = async (terminal: TerminalFactory, fixture: string, cwd = gitRepo()) => {
  const { log } = await wiremockRequests();
  olderSession(REPO);
  const term = startClaude(terminal, cwd, mod, wiremockEnv(fixture, log, 'gho_mod'), { cols: 160 });
  await expectTerminal(term.getByText(REFUSED)).toBeVisible({ timeout: 20_000 });
  return { term, log, cwd };
};

const openIssue = async (term: Awaited<ReturnType<typeof startBehindOlder>>['term'], row: string) => {
  term.write('\x18');
  term.write('\t');
  await expectTerminal(term.getByText(row)).toHaveStyle({ reverse: true });
  term.write('\r');
};

const toModel = (log: string, text: string) => requestLog(log).filter(({ url, body }) => url.includes('/v1/messages') && body.includes(text));

/**
 * Pressing `a` on issue #91 shows the fixed read-only label and adds no worktree or model call.
 */
test("A read-only session starts no agent from the issue's start agent button", async ({ terminal }) => {
  const { term, log, cwd } = await startBehindOlder(terminal, 'claude-code/issue-view');
  await openIssue(term, '#91 Open and in review');
  await expectTerminal(term.getByText('start agent')).toBeVisible({ timeout: 15_000 });
  term.write('a');
  await expectTerminal(term.getByText(`tf: no agent on #91: ${REFUSED}`)).toBeVisible({ timeout: 15_000 });
  expect(existsSync(path.join(cwd, '.worktrees/issue-91'))).toBe(false);
  expect(toModel(log, 'Work on issue #91')).toEqual([]);
}, 60_000);
