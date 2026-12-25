/**
 * tf's mod runs a claimed issue's agent as a tf-worker subagent on the issue's prompt, and once the subagent answers tf
 * delivers its commit as a pull request (#1990). The issue comes from the sync's store (#3396) and the model answers at
 * once from WireMock.
 */
import { beforeEach, describe, expect, test, vi } from 'vitest';
import {
  agentAnswers,
  agentAtWork,
  agentWorld,
} from '../../../utils/agent-world.ts';
import { claudePerTest } from '../../../utils/claude.ts';
import { timeLeft } from '../../../utils/until.ts';

/** Issue #91 is claimed, so tf asks the mod for its agent. */
describe("A claimed issue's subagent", () => {
  const claude = claudePerTest({ modelDelayMs: 0, world: agentWorld });

  beforeEach(() => agentAtWork(claude()), 60_000);

  /**
   * The subagent's answer is what lets tf deliver, here as a pull request. It ran on the issue's title and body and
   * tf-worker's brief, which holds the machine's contract: the agent once ran as general-purpose without that brief
   * (#1187), and in a repository with no agent types of its own, like this one, started nothing (#1330).
   */
  test('runs on the issue prompt and tf-worker brief, and its answer has tf open the pull request', async () => {
    const { github } = claude();
    await agentAnswers(claude());
    await vi.waitFor(
      async () =>
        expect(await github.writes()).toContainEqual(
          expect.stringMatching(/^POST .*\/pulls$/),
        ),
      { timeout: timeLeft(), interval: 10 },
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

  /**
   * It codes, and starts subagents of its own for independent parts (#1642). It has no tool that asks Kevin or that
   * leaves its worktree, as tf does everything outside it (#805).
   */
  test('has only the coding tools and the one that starts subagents', async () => {
    const { github } = claude();
    const [request] = (await github.requests()).filter(
      ({ absoluteUrl, body }) =>
        absoluteUrl.includes('/v1/messages') &&
        body.includes('Work on issue #91'),
    );
    const tools: { name: string }[] = JSON.parse(request?.body ?? '{}').tools;
    const names = tools.map(({ name }) => name);
    expect(names).toEqual(
      expect.arrayContaining(['Agent', 'Bash', 'Edit', 'Read', 'Write']),
    );
    // Some versions of Claude Code search through Bash and have no Glob or Grep.
    const coding = 'Agent Bash Edit Glob Grep Read Write'.split(' ');
    expect(names.filter(name => !coding.includes(name))).toEqual([]);
  });
});
