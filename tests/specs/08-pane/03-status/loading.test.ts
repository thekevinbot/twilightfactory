/**
 * The scheduled agents and the settings each open in a popover that reads tf's loop first (#1239, #1004). On a busy
 * machine that takes a moment, and Kevin can change his mind before the answer is there.
 */
import { beforeEach, describe, test } from 'vitest';
import { storedWorld } from '../../../utils/agent-world.ts';
import {
  claudePerTest,
  gone,
  openIssue,
  rung,
  shown,
} from '../../../utils/claude.ts';
import { viewTakesInput } from '../../../utils/claude-deaf.ts';
import { tfStatus } from '../../../utils/loop.ts';
import { KEY, step, takeKeys } from '../../../utils/pane.ts';
import { processIn } from '../../../utils/processes.ts';

const NEWEST = '#91 Newest issue';
const RELEASE = /release due/;
const STOPS = ['passing', /review(?= +release)/, RELEASE, '🤖', '⚙'];

/** tf's loop holds its answer until Escape has closed the popover, then gives it. */
describe.each([
  ['🤖', RELEASE],
  ['⚙', '🤖'],
])('The popover under %s, closed while it still loads', (button, before) => {
  const claude = claudePerTest({
    world: storedWorld(openIssue(91, 'Newest issue')),
  });
  beforeEach(async () => {
    const { cwd, env, term } = claude();
    await shown(term.getByText(RELEASE));
    await takeKeys(term, NEWEST);
    const way = STOPS.slice(0, STOPS.indexOf(button) + 1);
    for (const stop of way) {
      await step(
        term,
        stop === 'passing' ? KEY.up : KEY.right,
        term.getByText(stop),
      );
    }
    const loop = Number(processIn(cwd, '--pane'));
    process.kill(loop, 'SIGSTOP');
    term.write(KEY.enter);
    await shown(term.getByText('loading…'));
    await viewTakesInput();
    term.write(KEY.escape);
    await gone(term, 'loading…');
    process.kill(loop, 'SIGCONT');
    // Once the loop has answered this too, the popover has had its answer.
    await tfStatus(cwd, env);
    await viewTakesInput();
  }, 60_000);

  /** The answer came after the popover was gone and took the ring there, so the arrows did nothing until Kevin left the pane. */
  test('The arrows still move from its button', async () => {
    const { term } = claude();
    term.write(KEY.left);
    await rung(term.getByText(before));
  });
});
