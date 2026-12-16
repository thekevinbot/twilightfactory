/**
 * tf's mod runs a claimed issue's agent as a tf-worker subagent on the issue's prompt, and the subagent's answer marks
 * the worktree's state file complete, so tf can deliver (#1990). The issue comes from the sync's store (#3396) and the
 * model answers at once from WireMock.
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'curtaincall-cli/vitest';
import { afterAll, beforeAll, describe, expect, vi } from 'vitest';
import { FULL_WIDTH } from '../../../config.ts';
import { startClaude } from '../../../utils/claude-code.ts';
import { idleGitHub } from '../../../utils/github.ts';
import { answeringModel } from '../../../utils/model.ts';
import { checkout } from '../../../utils/repo.ts';
import { mainRun, seedStore } from '../../../utils/store.ts';

const repo = 'acme/widgets';

/** Issue #91 is claimed, so tf asks the mod for its agent. */
describe("A claimed issue's subagent", () => {
  let cwd: string;
  let sha: string;
  let github: Awaited<ReturnType<typeof idleGitHub>>;
  let model: Record<string, string>;
  beforeAll(async () => {
    ({ cwd, sha } = await checkout(repo));
    github = await idleGitHub(repo, sha);
    model = await answeringModel(github.token);
    await seedStore(cwd, {
      'main.json': { branch: 'main', sha },
      'runs/1.json': mainRun(1, sha),
      [`statuses/${sha}.json`]: { sha, statuses: [] },
      'issues/91.json': {
        number: 91,
        title: 'Fix the thing',
        body: 'The widget breaks on empty input.',
        state: 'open',
        labels: ['claim'],
        author: 'thekevinbot',
        url: `https://github.com/${repo}/issues/91`,
        createdAt: '2026-12-14T00:00:00Z',
      },
    });
  });
  afterAll(() => github.stop());

  /** The subagent's answer is what marks the state file complete, so tf can deliver. */
  test('marks the state file complete when it answers', async ({
    terminal,
  }) => {
    await startClaude(terminal, FULL_WIDTH, {
      cwd,
      env: { ...github.env, ...model },
    });
    const stateFile = path.join(
      cwd,
      '.worktrees/issue-91/.state/agent/agent.json',
    );
    await vi.waitFor(
      () => {
        const state = existsSync(stateFile)
          ? JSON.parse(readFileSync(stateFile, 'utf8')).state
          : undefined;
        if (state !== 'complete') {
          throw new Error(`state ${state}`);
        }
      },
      { timeout: 990, interval: 10 },
    );
  });

  /**
   * The run above sent the subagent the issue's title and body and tf-worker's brief, which holds the machine's
   * contract. The agent once ran as general-purpose without that brief (#1187), and in a repository with no agent types
   * of its own, like this one, started nothing (#1330).
   */
  test('ran on the issue prompt and tf-worker brief', async () => {
    const prompts = (await github.requests())
      .filter(({ absoluteUrl }) => absoluteUrl.includes('/v1/messages'))
      .map(({ body }) => body)
      .filter(body => body.includes('Work on issue #91'));
    expect(prompts[0]).toContain('Work on issue #91: Fix the thing');
    expect(prompts[0]).toContain('The widget breaks on empty input.');
    expect(prompts[0]).toContain('comment.md');
    expect(prompts[0]).toContain(
      "You are one of twilight factory's (tf's) agents.",
    );
  });
});
