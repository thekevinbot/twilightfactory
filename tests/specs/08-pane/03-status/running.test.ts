/** While tests run on main, the status row says how far the run has got and what has failed so far (#1027). */
import { describe, expect, test } from 'vitest';
import { claudePool, shown } from '../../../utils/claude-pool.ts';

const WIDE = 260;
const RUNNING = /tests running \(plain\)/;

const started: Parameters<typeof claudePool>[0]['started'] = term =>
  shown(term.getByText(RUNNING), 30_000);

/** A run began a minute ago, 412 of its 840 tests are done and none has failed. The last one that passed took 5 minutes. */
describe('A run with no failures', () => {
  const claude = claudePool({
    tests: 1,
    columns: WIDE,
    started,
    gitHub: { running: { done: 412, total: 840, failed: [] } },
  });

  /** The bar and the count say how much is left, and the clock runs against the last run that passed (#1023, #1027). */
  test("The row shows its time beside the last run's, a bar and the count", async () => {
    const { term } = claude();
    await shown(
      term.getByText(
        /tests running \(plain\) · 1:\d\d \/ ~5:00 ▰{3}▱{5} 412\/840/,
      ),
    );
    expect(term.getByText(/\d+ failed/).cells).toEqual([]);
  });
});

/** Two tests have failed so far, the first with a name longer than the row. */
describe('A run with failures', () => {
  const claude = claudePool({
    tests: 1,
    columns: WIDE,
    started,
    gitHub: {
      running: {
        done: 412,
        total: 840,
        failed: [
          `It ${'keeps a very long name '.repeat(10)}to the end`,
          'It shows help',
        ],
      },
    },
  });

  /** Kevin sees what broke before the run ends. The name is cut, so the release button keeps its place (#1027). */
  test('The row adds how many failed and the first name, cut to leave the buttons their room', async () => {
    const { term } = claude();
    await shown(
      term.getByText(/412\/840 · 2 failed It keeps a very long name.*release/),
    );
    expect(term.getByText('to the end').cells).toEqual([]);
  });
});
