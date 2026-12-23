/**
 * An issue agent that finishes with commits: tf pushes its branch and opens a ready pull request that fixes the issue
 * (#1207). Without trains auto-merge goes on right after (#913); under trains a train lands it, so it gets none (#1802).
 * Claimed issue #12 sits in the sync's store, its worktree holds the agent's commits, and GitHub answers only writes
 * (#3396).
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import {
  autoMerged,
  commit,
  type Finished,
  finished,
  STATE_FILE,
  until,
  WAIT_MS,
} from '../../../utils/delivery.ts';
import { warmTrain } from '../../../utils/train.ts';
import { git } from '../../../utils/train-git.ts';

warmTrain('acme/widgets', { merge: 'main' });

// The pull request tf opens for `commits`.
const firstPull = async (
  commits: Finished['commits'],
  onMain?: Finished['onMain'],
) => {
  const { opened } = await finished({ commits, ...(onMain ? { onMain } : {}) });
  // biome-ignore lint/suspicious/noMisplacedAssertion: called only from inside tests.
  expect(await until(async () => (await opened()).length > 0, WAIT_MS)).toBe(
    true,
  );
  const [pull] = await opened();
  return pull;
};

/** An issue's agent that finished with commits. */
describe('A finished issue agent', () => {
  /**
   * The pull request targets main from `issue-12`, takes the issue's title, opens ready and says `Fixes #12`. The models
   * behind the commits go in one `Model:` line, each named once in order (#1359). Without trains, auto-merge goes on.
   */
  test('has its branch pushed and a pull request opened that fixes the issue, names its models and has auto-merge on', async () => {
    const { github, branch, head, opened } = await finished({
      commits: dir => {
        commit(dir, 'a.txt', 'a\n', 'Fix', 'Model: anthropic/claude-opus-5-5');
        commit(dir, 'b.txt', 'b\n', 'Test', 'Model: anthropic/claude-sonnet-5');
        commit(dir, 'c.txt', 'c\n', 'Tidy', 'Model: anthropic/claude-opus-5-5');
      },
    });
    expect(
      await until(async () => autoMerged(await github.requests()), WAIT_MS),
    ).toBe(true);
    expect(branch('issue-12')).toBe(head);
    const [pull] = await opened();
    expect(pull).toMatchObject({
      head: 'issue-12',
      base: 'main',
      title: 'Issue 12',
    });
    expect(pull.draft ?? false).toBe(false);
    expect(pull.body).toContain('Fixes #12');
    expect(pull.body).toMatch(
      /^Model: anthropic\/claude-opus-5-5, anthropic\/claude-sonnet-5$/m,
    );
  });

  /** Under trains a train lands the pull request, so tf opens it ready without auto-merge (#1802, #1864). */
  test('under merge = train opens a ready pull request that fixes the issue, without auto-merge', async () => {
    const { github, opened } = await finished({
      merge: 'train',
      commits: dir => {
        commit(dir, 'a.txt', 'a\n', 'Fix');
      },
    });
    expect(await until(async () => (await opened()).length > 0, WAIT_MS)).toBe(
      true,
    );
    const [pull] = await opened();
    expect(pull).toMatchObject({ head: 'issue-12', base: 'main' });
    expect(pull.body).toContain('Fixes #12');
    expect(autoMerged(await github.requests())).toBe(false);
  });

  /** With its pull request open, delivery is a push and a new body, never a second pull request for the same branch (#1188). */
  test('with its pull request open has its new commits pushed there and the body rewritten from the branch', async () => {
    const { branch, head, opened, edited } = await finished({
      commits: dir => {
        commit(
          dir,
          'a.txt',
          'a\n',
          'Fix the thing',
          'The thing now returns early on empty input.',
        );
        git(dir, 'push', '-q', 'origin', 'HEAD:refs/heads/issue-12');
        commit(
          dir,
          'b.txt',
          'b\n',
          'Rework the thing',
          'The thing now throws on empty input.',
        );
      },
      open: dir => git(dir, 'rev-parse', 'HEAD~1'),
    });
    expect(await until(async () => (await edited()).length > 0, WAIT_MS)).toBe(
      true,
    );
    expect(branch('issue-12')).toBe(head);
    // The summary follows the agent's latest work, not the commit that opened the pull request.
    expect((await edited())[0]?.body).toBe(
      'The thing now throws on empty input.\n\nFixes #12',
    );
    expect(await opened()).toEqual([]);
  });

  /** The first commit's body is the pull request's summary, ahead of the subjects it would otherwise repeat (#251). */
  test("opens a pull request whose body opens with the first commit's body", async () => {
    const pull = await firstPull(dir => {
      commit(
        dir,
        'a.txt',
        'a\n',
        'Fix the thing',
        'The thing crashed on empty input, so it now returns early.',
      );
      git(dir, 'commit', '-q', '--allow-empty', '-m', 'Tidy', '-m', 'Later.');
    });
    expect(pull.body).toBe(
      'The thing crashed on empty input, so it now returns early.\n\nFixes #12',
    );
  });

  /**
   * No pull request waits on Kevin, so one whose commit still says it needs his approval opens ready like any other, and
   * the approval line never reaches its body (#1207).
   */
  test("keeps a commit's approval line out of its pull request, which opens ready", async () => {
    const pull = await firstPull(dir => {
      commit(
        dir,
        'a.txt',
        'a\n',
        'Add a state',
        'Agents wait on review now.',
        "Needs Kevin's approval: changes the state machine",
      );
    });
    expect(pull.draft ?? false).toBe(false);
    expect(pull.body).toBe('Agents wait on review now.\n\nFixes #12');
  });

  /** A pull request that changes a machine carries its diagram, Before and After, with what changed colored (#867, #1207). */
  test("opens a pull request that changes a machine's diagram with it Before and After", async () => {
    const file = 'packages/state-machines/issue/README.md';
    const readme = (lines: string[]) =>
      [
        '# Issue',
        '',
        '```mermaid',
        'flowchart TD',
        ...lines.map(line => `    ${line}`),
        '```',
        '',
      ].join('\n');
    const old = [
      'T[Tick] --> C{Closed?}',
      'C -- yes --> X[CLOSE]',
      'C -- no --> O[OLD]',
    ];
    const pull = await firstPull(
      dir => {
        commit(
          dir,
          file,
          readme([
            'T[Tick] --> C{Closed?}',
            'C -- yes --> X[CLOSE]',
            'C -- no --> W[WAIT]',
          ]),
          'Wait on an open issue',
        );
      },
      cwd => {
        commit(cwd, file, readme(old), 'Document the issue machine');
      },
    );
    const body: string = pull.body;
    const before = readme(old).split('```mermaid')[1]?.split('```')[0];
    expect(body).toContain(`### Before\n\n\`\`\`mermaid${before}\`\`\``);
    expect(body).toContain('### After');
    expect(body).toContain('C -- no --> W[WAIT]');
    expect(body).toContain(
      'classDef changed fill:#fde047,stroke:#a16207,color:#000',
    );
    expect(body).toContain('class W changed');
    expect(body).toContain('linkStyle 2 stroke:#eab308,stroke-width:3px');
    expect(body).not.toContain('linkStyle 0 ');
    expect(body).not.toContain('linkStyle 1 ');
    expect(body).toMatch(/Removed:.*O\[OLD\]/s);
    expect(body).toMatch(/Removed:.*C -- no --> O/s);
    expect(body).toContain('Fixes #12');
  });

  /**
   * An issue agent keeps its state file, so a push that goes through must drop the reason an earlier push was refused
   * (#1383). Otherwise the next restart sends the agent after a refusal that no longer applies.
   */
  test('drops an old push refusal from its state file once its push goes through', async () => {
    const { dir, opened } = await finished({
      commits: worktree => {
        commit(worktree, 'a.txt', 'a\n', 'Fix the thing');
      },
      state: { refused: 'lint: tab.ts is unformatted' },
    });
    const state = () =>
      JSON.parse(readFileSync(path.join(dir, STATE_FILE), 'utf8'));
    expect(
      await until(
        async () => (await opened()).length > 0 && !('refused' in state()),
        WAIT_MS,
      ),
    ).toBe(true);
    expect(state()).toEqual({ state: 'complete', tries: 1 });
  });
});
