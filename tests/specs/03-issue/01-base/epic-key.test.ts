/**
 * Agents work an epic's sub-issues, never the epic, so no agent starts on an epic from the pane (#1028). Pressing `a` on
 * an epic's row claims it (#1134). Seen through Claude Code with tf's mod, with the epic in the sync's store (#3396).
 */
import { existsSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, test, vi } from 'vitest';
import { claudePerTest, openIssue, shown } from '../../../utils/claude.ts';
import { timeLeft } from '../../../utils/until.ts';

/** Epic #120 with one open sub-issue, #121. */
describe("An epic's row", () => {
  const claude = claudePerTest();

  /** The bar leaves `a start an agent` off an epic's row, and `a` there adds claim to the epic and makes no worktree. */
  test("It leaves a off the bar on an epic's row, and a there claims it and starts no agent", async () => {
    const { cwd, github, seed, term } = claude();
    await seed({
      ...openIssue(120, 'Nest the pane'),
      ...openIssue(121, 'Draw the nest', { parent: 120 }),
    });
    await shown(term.getByText(/#120 Nest the pane/));
    term.write('\x18');
    term.write('\t');
    await shown(term.getByText('e expand'));
    expect(term.getByText('a start an agent').cells).toEqual([]);
    term.write('a');
    await vi.waitFor(
      async () =>
        expect(await github.writes()).toContainEqual(
          expect.stringMatching(/^POST .*\/issues\/120\/labels$/),
        ),
      { timeout: timeLeft(), interval: 10 },
    );
    expect(existsSync(path.join(cwd, '.worktrees/issue-120'))).toBe(false);
    // The a is the row's alone: passed on, it would be typed in the prompt and take the keys there.
    await shown(term.getByText('e expand'));
    expect(term.getByText(/❯ +a\b/).cells).toEqual([]);
  });
});
