/** A repository with thousands of open issues and pull requests (#1437). */
import { describe, expect, test } from 'vitest';
import { storedWorld } from '../../../utils/agent-world.ts';
import {
  claudePool,
  openIssue,
  repo,
  shown,
} from '../../../utils/claude-pool.ts';
import { openPull } from '../../../utils/train.ts';

// 400 of each still draw with every row in the tree; 2000 don't.
const COUNT = 2000;
const numbers = Array.from({ length: COUNT }, (_, index) => index + 1);
const createdAt = (number: number) =>
  new Date(Date.UTC(2026, 10, 1) + number * 60_000).toISOString();
const issues = numbers.map(number =>
  openIssue(number, `Issue number ${number}`, { createdAt: createdAt(number) }),
);
const pulls = numbers.map(number => ({
  [`pull-requests/${COUNT + number}.json`]: openPull(
    repo,
    COUNT + number,
    `issue-${number}`,
    `sha${number}`,
    { closes: [number], createdAt: createdAt(number) },
  ),
}));

/** 2000 open issues, each with an open pull request. */
describe('A list of thousands', () => {
  const claude = claudePool({
    tests: 1,
    world: storedWorld(Object.assign({}, ...issues, ...pulls)),
    started: term =>
      shown(term.getByText(`#${COUNT} Issue number ${COUNT}`), 45_000),
  });

  /** Claude Code skips a pane that asks it to draw too much and says so in its place, which once left it blank (#870). */
  test('draws the newest issues', () => {
    const { term } = claude();
    expect(term.getByText(`#${COUNT - 5} Issue number`).cells).not.toEqual([]);
    expect(term.getByText('skipped').cells).toEqual([]);
  });
});
