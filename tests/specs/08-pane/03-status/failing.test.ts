/** The status row while main fails: it names the issue whose agent is fixing it (#612). */
import { expect as expectTerminal } from 'curtaincall-cli';
import { describe, expect, test } from 'vitest';
import { storedWorld } from '../../../utils/agent-world.ts';
import {
  claudePerTest,
  openIssue,
  repo,
  sharedClaude,
  shown,
} from '../../../utils/claude.ts';
import { mainRun } from '../../../utils/store.ts';

const FIXING = 'fixing #93';
// Claude Code's dark theme, drawn in truecolor: an error, and what it dims text to.
const ERROR = 'ff6b80';
const DIMMED = '999999';

/** Main's newest run failed, and tf filed #93 for it. An older tf once asked Kevin a question there. */
describe('Main fails and has its issue', () => {
  const claude = claudePerTest({
    world: storedWorld(head => ({
      'runs/2.json': mainRun(2, head, { conclusion: 'failure' }),
      ...openIssue(93, 'main fails', {
        labels: ['red', 'claim'],
        comments: [
          {
            id: 1,
            kind: 'comment',
            author: 'thekevinbot',
            body: 'Which one?\n\n<!-- tf:asked -->',
            url: `https://github.com/${repo}/issues/93#issuecomment-1`,
            createdAt: '2026-12-14T01:00:00Z',
          },
        ],
      }),
    })),
    started: term => shown(term.getByText(FIXING)),
  });

  /** The fix never waits on Kevin, so the row doesn't say it does (#1481). tf's state stays out of Claude Code's own footer, so it is on the screen once (#743). */
  test('The row says which issue is fixing it, and nothing else on the screen does', () => {
    const { term } = claude();
    const rows = term.getBuffer().map(row => row.join(''));
    const screen = rows.join('\n');
    const prompt = rows.findLastIndex(row => row.includes('❯'));
    expect(prompt).toBeGreaterThan(0);
    expect(screen.split(FIXING)).toHaveLength(2);
    expect(screen).not.toContain('waiting on Kevin');
    // Above the prompt is the chat, where tf's notices belong.
    expect(rows.slice(prompt).join('\n')).not.toMatch(/\btf\b|fixing|failing/);
  });
});

/**
 * Main's newest run hit its job's time limit, and no issue is open for it. GitHub calls such a run cancelled, as it does
 * one somebody stopped, and says why only in the job's annotation.
 */
describe('Main fails and has no issue', () => {
  const claude = sharedClaude({
    env: { COLORTERM: 'truecolor' },
    world: storedWorld(head => ({
      'runs/2.json': mainRun(2, head, {
        conclusion: 'cancelled',
        jobs: [
          {
            id: 20,
            name: 'tests',
            status: 'completed',
            conclusion: 'cancelled',
            annotations: [
              'The job has exceeded the maximum execution time of 5m0s',
            ],
          },
        ],
      }),
    })),
    started: term => shown(term.getByText('failing')),
  });

  /** Nobody is on it yet, so the row must not claim a fix. The word is failing, never red (#612). */
  test('The row says failing, and not that anything is fixing it', () => {
    const { term } = claude();
    const screen = term
      .getBuffer()
      .map(row => row.join(''))
      .join('\n');
    expect(screen).toMatch(/🔴 +◯? *failing/);
    expect(screen).not.toMatch(/fixing|\bred\b/);
  });

  /** Its dot is the one thing on the row that has to stand out (#992). Nothing is released from a main that fails, so the button steps back (#571). */
  test('Its dot is the colour of an error, and the release button is dim', async () => {
    const { term } = claude();
    await expectTerminal(term.getByText(/◯(?= *failing)/)).toHaveFgColor(ERROR);
    await expectTerminal(term.getByText(/release(?= )/)).toHaveFgColor(DIMMED);
  });
});

/** Main's newest commit has no run yet, and GitHub refuses to start one. */
describe('GitHub refuses to start the tests on main', () => {
  const claude = claudePerTest({
    gitHub: { refuseDispatch: true },
    world: storedWorld({ 'runs/1.json': mainRun(1, 'a'.repeat(40)) }),
    started: term => shown(term.getByText('tests dispatch failed')),
  });

  /** "tests due" would read as if they were about to start, while nothing on main gets tested until the refusal ends (#1343). */
  test('The row says the dispatch failed, and not that tests are due', () => {
    const { term } = claude();
    expect(term.getByText(/🔴 +◯? *tests dispatch failed/).cells).not.toEqual(
      [],
    );
    expect(term.getByText('tests due').cells).toEqual([]);
  });
});

/** Somebody cancelled main's newest run. The one before it passed on the same commit. */
describe('A tests run on main was cancelled', () => {
  const claude = claudePerTest({
    world: storedWorld(head => ({
      'runs/2.json': mainRun(2, head, { conclusion: 'cancelled' }),
    })),
    started: term => shown(term.getByText(/passing|failing/)),
  });

  /** A cancelled run says nothing about main, so the row must not call it a failure (#349). */
  test('The row goes by the run before it', () => {
    const { term } = claude();
    expect(term.getByText('passing').cells).not.toEqual([]);
    expect(term.getByText('failing').cells).toEqual([]);
  });
});
