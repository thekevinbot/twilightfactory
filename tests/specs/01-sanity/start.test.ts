/**
 * Opening tf in a repository draws its issues without first flashing a failure. The mod reads the pane from tf's loop,
 * which listens on its socket only once it has started; a read before then is the loop starting, not tf crashing (#3396).
 */
import { describe, expect, test, vi } from 'vitest';
import { issue91, storedWorld } from '../../utils/agent-world.ts';
import { claudePerTest } from '../../utils/claude.ts';
import { timeLeft } from '../../utils/until.ts';

/** Claude Code watched from its first frame until the pane draws. */
describe('Opening tf', () => {
  let crashed = false;
  const claude = claudePerTest({
    world: storedWorld(issue91()),
    started: term =>
      vi.waitFor(
        () => {
          crashed ||= term.getByText('tf crashed').isVisible();
          if (!term.getByText(/#91 /).isVisible()) {
            throw new Error('the pane has not drawn #91');
          }
        },
        { timeout: timeLeft(), interval: 10 },
      ),
  });

  /** The pane shows issue #91 from the store, and never "tf crashed" on the way there. */
  test('It draws the issues on start without showing tf crashed', () => {
    expect(claude().term.getByText(/#91 /).isVisible()).toBe(true);
    expect(crashed).toBe(false);
  });
});
