/**
 * Delivery when a pull request's agent and its issue share a worktree (#1768). Issue #12 and its pull request #40 sit in
 * the sync's store, both agents done in `.worktrees/issue-12`, against a bare origin on disk (#3396).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import {
  commit,
  finished,
  repo,
  STATE_FILE,
  WAIT_MS,
} from '../../../utils/delivery.ts';
import { git } from '../../../utils/train-git.ts';
import { warmTrain } from '../../../utils/train.ts';
import { until } from '../../../utils/until.ts';

const refreshMs = 50;
warmTrain(repo, { merge: 'main', refreshMs });

/** Two finished agents in one worktree: the issue's and its pull request's. */
describe('An issue and its pull request sharing a worktree', () => {
  /**
   * The issue's machine once pushed the PR agent's commits, so the PR's machine found none and posted "The agent finished with no
   * commits". Now the issue side pushes nothing, and the PR's machine delivers its own agent's commits without a comment (#1768).
   */
  test("have the pull request agent's finished commits pushed, with no comment", async () => {
    let pushed = '';
    const { origin, github, ticks } = await finished({
      agent: 'pull',
      commits: dir => {
        git(dir, 'push', '-q', 'origin', 'HEAD:refs/heads/issue-12');
        pushed = git(dir, 'rev-parse', 'HEAD');
        commit(dir, 'change.txt', 'change\n', 'Fix the failing spec');
        mkdirSync(path.dirname(path.join(dir, STATE_FILE)), {
          recursive: true,
        });
        writeFileSync(
          path.join(dir, STATE_FILE),
          JSON.stringify({ state: 'complete', tries: 1 }),
        );
      },
      open: () => pushed,
      store: () => ({
        'issues/12.json': {
          number: 12,
          title: 'Issue 12',
          body: '',
          state: 'open',
          labels: ['claim', 'red'],
          author: 'thekevinscott',
          url: `https://github.com/${repo}/issues/12`,
          createdAt: '2026-12-14T00:00:00Z',
        },
      }),
      refreshMs,
    });
    expect(
      await until(
        () =>
          git(origin, 'log', '-1', '--format=%s', 'issue-12') ===
          'Fix the failing spec',
        WAIT_MS,
      ),
    ).toBe(true);
    // Two more ticks, so a comment either machine would post after the push has had its chance.
    expect(await ticks(2)).toBe(true);
    expect(await github.writes()).not.toContainEqual(
      expect.stringMatching(/\/issues\/(?:12|40)\/comments$/),
    );
  });
});
