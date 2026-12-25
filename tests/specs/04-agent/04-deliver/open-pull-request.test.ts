/**
 * An issue agent that finishes with commits: tf pushes its branch and opens a ready pull request that fixes the issue
 * (#1207), and without trains auto-merge goes on right after (#913).
 * Claimed issue #12 sits in the sync's store, its worktree holds the agent's commits, and GitHub answers only writes
 * (#3396).
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import {
  autoMerged,
  commit,
  finished,
  STATE_FILE,
} from '../../../utils/delivery.ts';
import { warmTrain } from '../../../utils/train.ts';
import { git } from '../../../utils/train-git.ts';
import { until } from '../../../utils/until.ts';

const MACHINE = 'packages/state-machines/issue/README.md';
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
const old = readme([
  'T[Tick] --> C{Closed?}',
  'C -- yes --> X[CLOSE]',
  'C -- no --> O[OLD]',
]);

warmTrain('acme/widgets', {
  merge: 'main',
  onMain: cwd => {
    commit(cwd, MACHINE, old, 'Document the issue machine');
  },
});

const opens = async ({
  opened,
}: Awaited<ReturnType<ReturnType<typeof finished>>>) => {
  // biome-ignore lint/suspicious/noMisplacedAssertion: called only from inside tests.
  expect(await until(async () => (await opened()).length > 0)).toBe(true);
  const [pull] = await opened();
  return pull;
};

/** An issue's agent that finished with commits written by two models. */
describe('A finished issue agent', () => {
  const finishedAgent = finished({
    commits: dir => {
      commit(dir, 'a.txt', 'a\n', 'Fix', 'Model: anthropic/claude-opus-5-5');
      commit(dir, 'b.txt', 'b\n', 'Test', 'Model: anthropic/claude-sonnet-5');
      commit(dir, 'c.txt', 'c\n', 'Tidy', 'Model: anthropic/claude-opus-5-5');
    },
  });

  /**
   * The pull request targets main from `issue-12`, takes the issue's title, opens ready and says `Fixes #12`. The models
   * behind the commits go in one `Model:` line, each named once in order (#1359). Without trains, auto-merge goes on.
   */
  test('has its branch pushed and a pull request opened that fixes the issue, names its models and has auto-merge on', async () => {
    const { github, branch, head, opened } = await finishedAgent();
    expect(await until(async () => autoMerged(await github.requests()))).toBe(
      true,
    );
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
});

/** An issue's agent that committed again after its pull request opened. */
describe('A finished issue agent with its pull request open', () => {
  const finishedAgent = finished({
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

  /** Delivery is a push and a new body, never a second pull request for the same branch (#1188). */
  test('has its new commits pushed there and the body rewritten from the branch', async () => {
    const { branch, head, opened, edited } = await finishedAgent();
    expect(await until(async () => (await edited()).length > 0)).toBe(true);
    expect(branch('issue-12')).toBe(head);
    // The summary follows the agent's latest work, not the commit that opened the pull request.
    expect((await edited())[0]?.body).toBe(
      'The thing now throws on empty input.\n\nFixes #12',
    );
    expect(await opened()).toEqual([]);
  });
});

/** An issue's agent whose first commit says what it did and why. */
describe('A finished issue agent whose first commit has a body', () => {
  const finishedAgent = finished({
    commits: dir => {
      commit(
        dir,
        'a.txt',
        'a\n',
        'Fix the thing',
        'The thing crashed on empty input, so it now returns early.',
      );
      git(dir, 'commit', '-q', '--allow-empty', '-m', 'Tidy', '-m', 'Later.');
    },
  });

  /** The first commit's body is the pull request's summary, ahead of the subjects it would otherwise repeat (#251). */
  test('opens a pull request whose body opens with it', async () => {
    const pull = await opens(await finishedAgent());
    expect(pull.body).toBe(
      'The thing crashed on empty input, so it now returns early.\n\nFixes #12',
    );
  });
});

/** An issue's agent whose commit still says it needs Kevin's approval, from when some did. */
describe('A finished issue agent whose commit asks for approval', () => {
  const finishedAgent = finished({
    commits: dir => {
      commit(
        dir,
        'a.txt',
        'a\n',
        'Add a state',
        'Agents wait on review now.',
        "Needs Kevin's approval: changes the state machine",
      );
    },
  });

  /** No pull request waits on Kevin, so it opens ready like any other, and the approval line never reaches its body (#1207). */
  test('opens a ready pull request without the approval line', async () => {
    const pull = await opens(await finishedAgent());
    expect(pull.draft ?? false).toBe(false);
    expect(pull.body).toBe('Agents wait on review now.\n\nFixes #12');
  });
});

/** An issue's agent that changed a state machine's README. */
describe("A finished issue agent that changed a machine's diagram", () => {
  const finishedAgent = finished({
    commits: dir => {
      commit(
        dir,
        MACHINE,
        readme([
          'T[Tick] --> C{Closed?}',
          'C -- yes --> X[CLOSE]',
          'C -- no --> W[WAIT]',
        ]),
        'Wait on an open issue',
      );
    },
  });

  /** Its pull request carries the diagram, Before and After, with what changed colored (#867, #1207). */
  test('opens a pull request with it Before and After', async () => {
    const pull = await opens(await finishedAgent());
    const body: string = pull.body;
    const before = old.split('```mermaid')[1]?.split('```')[0];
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
});

/** An issue's agent that finished again after a push of its commits was refused. */
describe('A finished issue agent with an old push refusal', () => {
  const finishedAgent = finished({
    commits: worktree => {
      commit(worktree, 'a.txt', 'a\n', 'Fix the thing');
    },
    state: { refused: 'lint: tab.ts is unformatted' },
  });

  /**
   * An issue agent keeps its state file, so a push that goes through must drop the reason an earlier push was refused
   * (#1383). Otherwise the next restart sends the agent after a refusal that no longer applies.
   */
  test('has it dropped from its state file once its push goes through', async () => {
    const { dir, opened } = await finishedAgent();
    const state = () =>
      JSON.parse(readFileSync(path.join(dir, STATE_FILE), 'utf8'));
    expect(
      await until(
        async () => (await opened()).length > 0 && !('refused' in state()),
      ),
    ).toBe(true);
    expect(state()).toEqual({ state: 'complete', tries: 1 });
  });
});
