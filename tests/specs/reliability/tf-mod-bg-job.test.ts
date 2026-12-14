/** The mod stays off in a Claude Code background job (#663). */
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';
import { expect } from 'vitest';
import { gitRepo } from '../../utils/repos.ts';
import { cleanUpUnits, specRepo, units } from '../../utils/systemd.ts';
import { requestLog, wiremockEnv, wiremockRequests } from '../../utils/wiremock.ts';
import { systemdEnv } from '../../utils/user-manager.ts';
import { startClaude } from '../../utils/claude-code.ts';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

/**
 * A background job, such as a fork of an earlier session, runs as a child of `claude bg-pty-host`. Nobody sees it, so
 * it must not become tf's active session or start agents (#663).
 */
test('It registers no session and starts no agents in a Claude Code background job', async ({ terminal }) => {
  const { log } = await wiremockRequests();
  const repo = specRepo();
  cleanUpUnits(repo);
  const cwd = gitRepo(repo);
  const term = startClaude(
    terminal,
    cwd,
    mod,
    { ...systemdEnv(), ...wiremockEnv('pr-pane/recent', log, 'gho_mod') },
    {
      cols: 160,
      parent: 'claude bg-pty-host',
    },
  );
  await expectTerminal(term.getByText(/Claude Code v\d/)).toBeVisible({ timeout: 15_000 });
  // The mod says so once it has decided to stay off (#1320).
  await expectTerminal(term.getByText('tf: off in a background session')).toBeVisible({ timeout: 15_000 });
  expect(units(repo)).toEqual([]);
  expect(requestLog(log).filter(({ url, body }) => url.includes('/v1/messages') && body.includes('Work on issue #'))).toEqual([]);
}, 60_000);
