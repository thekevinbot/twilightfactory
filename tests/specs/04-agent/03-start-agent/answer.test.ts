/**
 * tf's mod runs a claimed issue's agent as a tf-worker subagent on the issue's prompt, and once the subagent answers tf
 * delivers its commit as a pull request (#1990). The issue comes from the sync's store (#3396) and the model answers at
 * once from WireMock.
 */
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, test, vi } from 'vitest';
import {
  claudePool,
  openIssue,
  repo,
  shown,
} from '../../../utils/claude-pool.ts';
import { checkout } from '../../../utils/repo.ts';
import { git } from '../../../utils/train-git.ts';

const issue = (labels: string[]) =>
  openIssue(91, 'Fix the thing', {
    body: 'The widget breaks on empty input.',
    labels,
  });

// Origin is a bare repository on disk, so tf can push to it, and #91's worktree holds the commit its agent delivers.
const world = async () => {
  const made = await checkout(repo);
  const root = await mkdtemp(path.join(tmpdir(), 'tf-origin-'));
  const origin = path.join(root, 'github.com', `${repo}.git`);
  git(root, 'init', '-q', '--bare', '-b', 'main', origin);
  git(made.cwd, 'remote', 'set-url', 'origin', origin);
  git(made.cwd, 'push', '-q', 'origin', 'HEAD:main');
  const dir = path.join(made.cwd, '.worktrees/issue-91');
  git(made.cwd, 'worktree', 'add', '-q', dir, '-b', 'issue-91');
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'fix');
  return made;
};

/** Issue #91 is claimed, so tf asks the mod for its agent. */
describe("A claimed issue's subagent", () => {
  const claude = claudePool({ tests: 1, modelDelayMs: 0, world });

  /**
   * The subagent's answer is what lets tf deliver, here as a pull request. It ran on the issue's title and body and
   * tf-worker's brief, which holds the machine's contract: the agent once ran as general-purpose without that brief
   * (#1187), and in a repository with no agent types of its own, like this one, started nothing (#1330).
   */
  test('runs on the issue prompt and tf-worker brief, and its answer has tf open the pull request', async () => {
    const { github, seed, term } = claude();
    await seed(issue([]));
    await shown(term.getByText(/#91 /));
    await seed(issue(['claim']));
    await vi.waitFor(
      async () =>
        expect(await github.writes()).toContainEqual(
          expect.stringMatching(/^POST .*\/pulls$/),
        ),
      { timeout: 900, interval: 10 },
    );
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
