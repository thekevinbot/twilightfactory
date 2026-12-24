/** While tests run on main, the status row says how far the run has got and what has failed so far (#1027). */
import { describe, expect, test } from 'vitest';
import { claudePool, repo, shown } from '../../../utils/claude-pool.ts';
import { checkout } from '../../../utils/repo.ts';
import { mainRun } from '../../../utils/store.ts';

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

/** Two of the 412 tests done have failed, one in each of the run's two shards, which report apart (#1024). */
describe('A run with failures', () => {
  const claude = claudePool({
    tests: 1,
    columns: WIDE,
    started,
    gitHub: {
      running: {
        done: 412,
        total: 840,
        failed: ['It opens the menu', 'It shows help'],
      },
    },
  });

  /** Kevin sees that something broke before the run ends. The clock is cut rather than the count, and the buttons keep their room (#1027). */
  test('The row adds how many failed, with the buttons still beside it', async () => {
    await shown(
      claude().term.getByText(/412\/840 · 2 failed.* review +release due/),
    );
  });
});

/** A run began 6 minutes ago, and the last one that passed took 5. */
describe('A run past its usual time', () => {
  const claude = claudePool({
    tests: 1,
    columns: WIDE,
    started,
    world: async () => ({
      ...(await checkout(repo)),
      files: {
        'runs/2.json': mainRun(2, 'a'.repeat(40), {
          status: 'in_progress',
          conclusion: null,
          startedAt: new Date(Date.now() - 6 * 60_000).toISOString(),
        }),
      },
    }),
  });

  /** An estimate it has already passed would tell Kevin nothing (#1023). */
  test('The row shows its time alone', async () => {
    const { term } = claude();
    await shown(term.getByText(/tests running \(plain\) · 6:\d\d/));
    expect(term.getByText('~5:00').cells).toEqual([]);
  });
});
