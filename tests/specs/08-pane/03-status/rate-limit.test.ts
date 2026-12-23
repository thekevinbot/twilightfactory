/** GitHub's rate limit on the status row: while it is spent tf reads nothing, so the row says so and until when (#594). */
import { beforeEach, describe, test } from 'vitest';
import { claudePool, shown } from '../../../utils/claude-pool.ts';
import { until } from '../../../utils/delivery.ts';

const HOUR_MS = 3_600_000;
const reset = new Date(Date.now() + HOUR_MS);

/** GitHub refuses everything tf asks for the next hour. */
describe("The token's rate limit is spent", () => {
  const claude = claudePool({
    tests: 1,
    gitHub: { limitedUntil: reset },
    started: term => shown(term.getByText(/review +/), 30_000),
  });
  beforeEach(async () => {
    const { github } = claude();
    await until(async () => (await github.requests()).length > 0, 30_000);
  }, 60_000);

  /** Without it the list just stops changing, and Kevin can't tell a pause from a broken tf. */
  test('The row shows the pause and when it ends', async () => {
    const at = reset.toTimeString().slice(0, 5);
    await shown(claude().term.getByText(`⏸ GitHub rate limit · resets ${at}`));
  });
});
