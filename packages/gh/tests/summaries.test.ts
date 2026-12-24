/** Specs for the one-line summaries of pull requests, issues and runs that give the chat in tf's session context about the repo (#106). */
import { expect, test } from 'vitest';
import * as gh from '../src/index.js';

/** One line per pull request keeps the context short. */
test('pullRequestLine fits a pull request on one line', () => {
  expect(
    gh.pullRequestLine({
      number: 7,
      title: 'Fix "it"',
      url: 'https://github.com/owner/name/pull/7',
      draft: true,
      author: 'someone',
      head: 'fix-it',
      state: 'open',
    }),
  ).toBe('#7 open draft "Fix \\"it\\"" by someone from fix-it https://github.com/owner/name/pull/7');
});

/** An issue with no labels gets no empty brackets. */
test('issueLine shows labels only when there are some', () => {
  const issue = { number: 5, title: 'a bug', url: 'https://github.com/owner/name/issues/5', labels: [] };
  expect(gh.issueLine(issue)).toBe('#5 "a bug" https://github.com/owner/name/issues/5');
  expect(gh.issueLine({ ...issue, labels: ['red'] })).toBe('#5 "a bug" [red] https://github.com/owner/name/issues/5');
});

/** A run's line holds what tells runs apart at a glance. */
test('runLine shows the kind, status, conclusion and short head', () => {
  const run = {
    id: 1,
    status: 'completed',
    conclusion: 'failure',
    createdAt: '2026-11-24T10:00:00Z',
    headSha: 'abcdef0123',
    displayTitle: 'Tests (measured)',
    url: 'https://github.com/owner/name/actions/runs/1',
  };
  expect(gh.runLine(run)).toBe('measured completed failure abcdef0 2026-11-24T10:00:00Z https://github.com/owner/name/actions/runs/1');
  expect(gh.runLine({ ...run, status: 'in_progress', conclusion: '', displayTitle: 'Tests (plain)' })).toBe(
    'plain in_progress abcdef0 2026-11-24T10:00:00Z https://github.com/owner/name/actions/runs/1',
  );
});
