/**
 * An issue's agent knows only what its task tells it: it can't reach GitHub, and nobody answers its questions. These specs
 * read the task tf gives issue #12's agent, with `tf prompt`, for the rules it has to carry (#805, #817).
 */
import { beforeAll, describe, expect, test } from 'vitest';
import { runTf } from '../../../utils/command.ts';
import { storedIssue } from '../../../utils/store.ts';
import { sharedLoop } from '../../../utils/warm-loop.ts';

const repo = 'acme/widgets';
const tf = sharedLoop(repo, ({ seed }) =>
  seed({
    'issues/12.json': storedIssue(repo, 12),
    'issues/13.json': storedIssue(repo, 13, { labels: ['red'] }),
  }),
);

/** The rules in the task of an issue's agent. */
describe("An issue agent's task", () => {
  let task = '';
  beforeAll(async () => {
    ({ stdout: task } = await runTf(
      tf().cwd,
      tf().env,
      'prompt',
      'issue',
      '12',
    ));
  }, 60_000);

  /** Each rule the agent would break if its task left it out. */
  test.each([
    [
      'names its branch, which tf finds its work by (#701)',
      [/on branch `issue-12`/],
    ],
    [
      'says to decide, flag and commit, as nobody answers a question (#1232, #1449)',
      [
        /Nobody will answer a question/,
        /pick the simplest choice that fits, and commit/,
        /`\.tf\/review\/\{hash\}\/comment\.toml`/,
        /`source = "issue #12"`/,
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
      'has it commit a review file when there is nothing to change (#1463)',
      [/nothing to change, commit only a review file/],
    ],
    [
      'says where to name the issue that blocks it',
      [/`\.state\/agent\/blocked-by\.md`/],
    ],
    [
      "asks for the commit body that opens the pull request's (#251)",
      [/first commit message a body of one or two plain sentences/],
    ],
    [
      "asks it to check its change against Kevin's decisions (#1243)",
      [
        /Decisions:[^\n]*hand-back/,
        /Decisions:[^\n]*first commit/,
        /Decisions:[^\n]*`level = 0`/,
        /Decisions:[^\n]*`None`/,
      ],
    ],
    [
      'asks for the failing spec alone in the first commit, its failure under Red: (#919)',
      [
        /first commit holds only the new or changed spec/,
        /`Red:`/,
        /don't run the spec again/,
      ],
    ],
    [
      'sends its other specs to GitHub Actions, as this machine ran out of memory (#1704)',
      [/prefer `tf test`, which runs it on GitHub Actions/],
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

  /**
   * An issue's agent never comments (#1463), no pull request waits on Kevin or opens as a draft (#1207), and a flag is a
   * file and never a marker in the code (#1454). Only a fixer hears about main's failing run (#2464).
   */
  test('It asks for no comment, no approval, no draft and no flag marker, and mentions no failing run', () => {
    expect(task).toContain('Work on issue #12');
    expect(task).not.toContain('failing tests run');
    expect(task).not.toMatch(/comment\.md|Kevin's approval|draft|<FLAG:/i);
  });
});

/** Issue #13 is the one tf filed for a failed run on main, so its agent is the fixer (#2464). */
describe("A fixer's task", () => {
  let task = '';
  beforeAll(async () => {
    ({ stdout: task } = await runTf(
      tf().cwd,
      tf().env,
      'prompt',
      'issue',
      '13',
    ));
  }, 60_000);

  /** The fixer works from the commit that failed. Newer main can fail in other ways, which are the next fixer's (#2464). */
  test('It says the branch starts from the commit that failed, and to leave newer main out', () => {
    expect(task).toContain("This issue is main's failing tests run");
    expect(task).toContain('starts from the commit that run tested');
    expect(task).toContain("don't merge newer main in");
  });
});
