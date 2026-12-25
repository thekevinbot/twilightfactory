/**
 * An issue row shows a robot and a spinning dot while its agent works (#659, #995), in the same columns as every other
 * row, so the list reads as a table (#961). A session reset (/clear) never restarts an agent that finished (#1461). Seen
 * through Claude Code with tf's mod, with the issues in the sync's store (#3396).
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, test } from 'vitest';
import { storedWorld } from '../../../utils/agent-world.ts';
import {
  claudePerTest,
  gone,
  openIssue,
  repo,
  shown,
} from '../../../utils/claude.ts';
import { openPull, trainStore } from '../../../utils/train.ts';
import { git, trainCheckout } from '../../../utils/train-git.ts';
import { answerModel } from '../../../utils/model.ts';

const issues = (labels: string[] = []) => ({
  ...openIssue(91, 'Open and in review', { labels }),
  ...openIssue(90, 'Open since last week', {
    createdAt: '2026-12-07T00:00:00Z',
  }),
});

const comment = {
  id: 1,
  kind: 'comment',
  author: 'thekevinscott',
  body: 'Please also handle a null input.',
  url: `https://github.com/${repo}/pull/92#issuecomment-1`,
  createdAt: '2026-12-14T12:00:00Z',
  bot: false,
};

// Pull request #92 from issue-91, which closes #91.
const pull = (sha: string, comments: object[]) => ({
  'pull-requests/92.json': openPull(repo, 92, 'issue-91', sha, {
    fixes: [91],
    comments,
  }),
});

// Pull request #92 is open in issue #91's worktree, with its head committed long before any comment on it.
const pulledWorld = async () => {
  const made = await trainCheckout(repo, [92], {
    committed: new Date('2026-12-01T00:00:00Z'),
  });
  const { cwd, main } = made;
  const sha = made.heads.get(92) ?? '';
  git(cwd, 'push', '-q', 'origin', `${sha}:refs/heads/issue-91`);
  git(cwd, 'fetch', '-q', 'origin');
  const worktree = path.join(cwd, '.worktrees/issue-91');
  git(cwd, 'worktree', 'add', '-q', worktree, '-b', 'issue-91', sha);
  return {
    cwd,
    sha: main,
    files: {
      ...trainStore(made, []),
      ...openIssue(91, 'Open and in review'),
      ...pull(sha, []),
      'merge-states.json': {
        pullRequests: [
          {
            number: 92,
            head: sha,
            mergeable: 'MERGEABLE',
            mergeStateStatus: 'CLEAN',
          },
        ],
      },
    },
  };
};

/** What an issue row shows about its agent. */
describe("An issue row's agent", () => {
  const claude = claudePerTest({
    modelDelayMs: 60_000,
    env: { TF_SPIN_FRAME: '0' },
    world: storedWorld(issues()),
  });

  /**
   * #91 is claimed, so its agent starts, and its row shows a robot and a spinner, held to its first frame. The model never
   * answers, so the agent stays at work. #91's title stays in #90's column.
   */
  test('The row of an issue whose agent works shows a robot and a spinning dot, in the same columns', async () => {
    const { seed, term } = claude();
    await shown(term.getByText(/#91 /));
    await seed(issues(['claim']));
    await shown(term.getByText(/🤖 +◐ #91 Open and in review/));
    const column = (text: string) => term.getByText(text).cells[0]?.col;
    expect(column('#91 Open and in review')).toBe(
      column('#90 Open since last week'),
    );
  });

  /** #91's agent has finished, and Kevin has said something and typed /clear, so the chat is empty again. */
  describe('after /clear, once it has finished', () => {
    const stateFile = () =>
      path.join(claude().cwd, '.worktrees/issue-91/.state/agent/agent.json');
    beforeEach(async () => {
      const { cwd, github, term } = claude();
      const worktree = path.join(cwd, '.worktrees/issue-91');
      git(cwd, 'worktree', 'add', '-q', worktree, '-b', 'issue-91');
      mkdirSync(path.dirname(stateFile()), { recursive: true });
      writeFileSync(
        stateFile(),
        JSON.stringify({ state: 'complete', tries: 1 }),
      );
      await answerModel(github.token, { has: 'Anyone there?' }, 'Only me.');
      await answerModel(
        github.token,
        { has: 'Before the clear', without: 'Anyone there?' },
        'Heard you.',
      );
      await shown(term.getByText(/#91 /));
      term.submit('Before the clear');
      await shown(term.getByText('Heard you.'));
      term.submit('/clear');
      await gone(term, 'Heard you.');
    }, 60_000);

    /** After /clear the pane comes back and nothing claims #91, whose agent finished (#1461). */
    test('The mod starts no agent on the issue', async () => {
      const { github, term } = claude();
      // By the new session's first answer, whatever it does at its start is done.
      term.submit('Anyone there?');
      await shown(term.getByText('Only me.'));
      await shown(term.getByText(/#91 /));
      expect(
        (await github.writes()).filter(write =>
          /\/issues\/91\/labels$/.test(write),
        ),
      ).toEqual([]);
      expect(JSON.parse(readFileSync(stateFile(), 'utf8'))).toMatchObject({
        state: 'complete',
      });
    });
  });
});

/**
 * Pull request #92 from `issue-91` closes #91, and a new comment on it starts its agent. The row is #91's, so it shows no
 * robot, but its dot spins while the pull request's agent works (#995). The spinner holds its first frame.
 */
describe("An issue row whose pull request's agent works", () => {
  const claude = claudePerTest({
    env: { TF_SPIN_FRAME: '0' },
    world: pulledWorld,
  });
  let head = '';
  beforeEach(async () => {
    const { cwd, term } = claude();
    head = git(cwd, 'rev-parse', 'issue-91');
    await shown(term.getByText('#91 Open and in review'), 30_000);
  }, 60_000);

  /** The robot is for an issue's own agent, and this one is the pull request's (#995). */
  test('The dot spins on a row whose pull request has an agent at work, though the row shows no robot', async () => {
    const { seed, term } = claude();
    await seed(pull(head, [comment]));
    // Claude Code's own list names each agent it runs.
    await shown(term.getByText('◯ pr #92'));
    await shown(term.getByText('◐ #91 Open and in review'));
    const [row] = term.getByText('#91 Open and in review').cells;
    expect(
      term.getByText('🤖').cells.filter(cell => cell.row === row?.row),
    ).toEqual([]);
  });
});
