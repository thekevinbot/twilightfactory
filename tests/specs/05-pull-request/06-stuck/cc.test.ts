/** 05-pull-request/06-stuck, seen through Claude Code with tf's mod. Specs moved from tests/specs-backup, one describe per old file. */
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';
import { startClaude } from '../../../utils-scheduled-to-be-deleted/claude-code.ts';
import { wiremockEnv } from '../../../utils-scheduled-to-be-deleted/wiremock.ts';
import { wiremockRequests } from '../../../utils-scheduled-to-be-deleted/wiremock.ts';
import { gitRepo } from '../../../utils-scheduled-to-be-deleted/repos.ts';
import { describe } from 'vitest';

/**
 * A pull request GitHub has blocked for hours shows as stuck in its issue's row (#1274).
 */
describe('oversight/tf-mod-pr-stuck', () => {
  const mod = fileURLToPath(
    new URL('../../../packages/twilight-factory/mod', import.meta.url),
  );

  /**
   * Pull request #92 has auto-merge on and its required check passing, yet GitHub has blocked it for hours (#1274). Its cell
   * shows a fixed label, never GitHub's reason (#835).
   */
  test('It labels a stuck pull request stuck', async ({ terminal }) => {
    const { log } = await wiremockRequests();
    const term = startClaude(
      terminal,
      await gitRepo(),
      mod,
      { ...wiremockEnv('tf-mod/pr-stuck', log, 'gho_mod') },
      { cols: 160 },
    );
    await expectTerminal(
      term.getByText(/#91 Open and in review.*#92 stuck/),
    ).toBeVisible({ timeout: 15_000 });
  }, 60_000);
});
