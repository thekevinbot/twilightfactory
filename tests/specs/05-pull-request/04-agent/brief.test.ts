/**
 * A pull request's agent starts on a branch someone else wrote, with no GitHub access and nobody to ask. These specs read
 * the task tf gives pull request #40's agent, with `tf prompt`, for the rules it has to carry (#817).
 */
import { beforeAll, describe, expect, test } from 'vitest';
import { runTf } from '../../../utils/command.ts';
import { openPull } from '../../../utils/train.ts';
import { sharedLoop } from '../../../utils/warm-loop.ts';

const repo = 'acme/widgets';
const tf = sharedLoop(repo, ({ seed }) =>
  seed({
    'pull-requests/40.json': openPull(repo, 40, 'fix-widget', 'a'.repeat(40)),
  }),
);

/** The rules in the task of a pull request's agent. */
describe("A pull request agent's task", () => {
  let task = '';
  beforeAll(async () => {
    ({ stdout: task } = await runTf(tf().cwd, tf().env, 'prompt', 'pr', '40'));
  }, 60_000);

  /** Each rule the agent would break if its task left it out. */
  test.each([
    [
      'names the pull request and its branch, which its commits go to',
      [
        /pull request #40 \(https:\/\/github\.com\/acme\/widgets\/pull\/40\)/,
        /on its branch `fix-widget`/,
      ],
    ],
    [
      'says to decide, flag and commit, as nobody answers a question (#1232, #1449)',
      [
        /Nobody will answer a question/,
        /pick the simplest choice that fits, and commit/,
        /`\.tf\/review\/\{hash\}\/comment\.toml`/,
        /`source = "pr #40"`/,
      ],
    ],
    [
      'says what each flag must tell Kevin (#1963)',
      [
        /for Kevin as the Flags section of AGENTS\.md says/,
        /what tf now does differently, why, why it is flagged and what he should check/,
      ],
    ],
    [
      'has it write a comment only when there is nothing to change',
      [/comment\.md` only when there is nothing to change/],
    ],
    [
      "asks it to check its change against Kevin's decisions (#1243)",
      [/Decisions:[^\n]*hand-back/, /Decisions:[^\n]*`level = 0`/],
    ],
    [
      'says to install again after a merge that changes a lockfile (#1426)',
      [/merge changed a lockfile.*`worktree_setup`.*`\.twilightfactory\.toml`/],
    ],
  ] as const)('It %s', (_rule, says) => {
    for (const words of says) {
      expect(task).toMatch(words);
    }
  });

  /** A flag is a file (#1454), so the task never shows the marker that once stood in code. */
  test('It names no flag marker', () => {
    expect(task).toContain('pull request #40');
    expect(task).not.toContain('<FLAG:');
  });
});
