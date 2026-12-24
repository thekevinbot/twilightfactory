/**
 * tf makes an agent's worktree while another process, such as Claude Code, is making one. git creates the new branch,
 * then fails on the half-made worktree, so a second try finds the branch already there (#3396).
 */
import path from 'node:path';
import { expect, test } from 'vitest';
import { slowGit } from '../../../utils/slow-git.ts';
import {
  LOOKED,
  startTrain,
  trainStore,
  warmTrain,
} from '../../../utils/train.ts';
import { git, trainCheckout } from '../../../utils/train-git.ts';
import { settledAfter } from '../../../utils/until.ts';

const repo = 'acme/widgets';

warmTrain(repo, { env: { PATH: slowGit('add beside another') } });

/** The agent waited for tf's next look, and the pane showed git's error meanwhile (#3396). */
test('The agent of claimed issue #12 starts, with no git error shown, while another worktree is being made', async () => {
  const checkout = await trainCheckout(repo, []);
  const { output, starts } = await startTrain(checkout, {
    ...trainStore(checkout, []),
    'issues/12.json': {
      number: 12,
      title: 'Widget',
      body: '',
      state: 'open',
      labels: ['claim'],
      author: 'thekevinbot',
      url: `https://github.com/${repo}/issues/12`,
      createdAt: '2026-12-14T00:00:00Z',
    },
  });
  expect(await settledAfter(output, LOOKED)).toBe(true);
  expect(output()).not.toContain('fatal:');
  expect(starts().map(({ kind, number }) => [kind, number])).toEqual([
    ['issue', 12],
  ]);
  expect(
    git(
      path.join(checkout.cwd, '.worktrees/issue-12'),
      'branch',
      '--show-current',
    ),
  ).toBe('issue-12');
});
