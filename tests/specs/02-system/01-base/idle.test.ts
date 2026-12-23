/** An idle repository: main's head passed its tests, so tf shows main passing and writes nothing to GitHub (#3396). */
import { describe, expect, test } from 'vitest';
import { claudePool, shown } from '../../../utils/claude-pool.ts';

/** An idle repository, with main's passing run in the store. */
describe('An idle repository', () => {
  const claude = claudePool({ tests: 1 });

  /** The mod starts tf's loop, reads main's passing run from the store, and draws it with no dot beside it (#991). */
  test('The pane shows main passing on an idle repository with no dot, and tf writes nothing to GitHub', async () => {
    const { github, term } = claude();
    await shown(term.getByText(/🟢\s+passing/));
    expect(term.getByText('tests running').isVisible()).toBe(false);
    const [state] = term.getByText('🟢').cells;
    expect(
      term.getByText(/[◯●]/).cells.filter(cell => cell.row === state?.row),
    ).toEqual([]);
    expect(await github.writes()).toEqual([]);
  });
});
