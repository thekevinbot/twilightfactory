/** The status row while main fails: it names the issue whose agent is fixing it (#612). */
import { describe, expect, test } from 'vitest';
import { storedWorld } from '../../../utils/agent-world.ts';
import {
  claudePool,
  openIssue,
  repo,
  shown,
} from '../../../utils/claude-pool.ts';
import { mainRun } from '../../../utils/store.ts';

const FIXING = 'fixing #93';

/** Main's newest run failed, and tf filed #93 for it. An older tf once asked Kevin a question there. */
describe('Main fails and has its issue', () => {
  const claude = claudePool({
    tests: 1,
    world: storedWorld({
      'runs/2.json': mainRun(2, 'a'.repeat(40), { conclusion: 'failure' }),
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
    }),
    started: term => shown(term.getByText(FIXING), 30_000),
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

/** Main's newest run hit GitHub's time limit, and no issue is open for it. */
describe('Main fails and has no issue', () => {
  const claude = claudePool({
    tests: 1,
    world: storedWorld({
      'runs/2.json': mainRun(2, 'a'.repeat(40), { conclusion: 'timed_out' }),
    }),
    started: term => shown(term.getByText('failing'), 30_000),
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
});
