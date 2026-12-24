/**
 * How soon the pane answers a key, from the press to the change on screen. Kevin: "Most functions in tf, including
 * those that depend on external endpoints, should resolve in under .1s" (#3660).
 */
import { setTimeout as sleep } from 'node:timers/promises';
import { beforeEach, describe, expect, test } from 'vitest';
import { storedWorld } from '../../utils/agent-world.ts';
import {
  claudePool,
  gone,
  openIssue,
  rung,
  shown,
} from '../../utils/claude-pool.ts';
import { KEY, takeKeys } from '../../utils/pane.ts';

const BUDGET_MS = 100;
const ROUNDS = 5;
// Claude Code ignores keys for 300 ms after a view mounts, which shows on no screen.
const MOUNT_MS = 400;
const NEWEST = '#91 Newest issue';
const STATUS = /passing(?= +review)/;
const REVIEW = /review(?= +release)/;
const OLDER = '#90 Older issue';
const RUN = 'trigger plain run';
const BODY = 'Last line of the body';

/** One session, its keys pressed five times over. */
describe('A key in the pane', () => {
  const claude = claudePool({
    tests: 1,
    world: storedWorld({
      ...openIssue(91, 'Newest issue', { body: BODY }),
      ...openIssue(90, 'Older issue', { createdAt: '2026-12-07T00:00:00Z' }),
    }),
  });
  const medians: Record<string, number> = {};
  beforeEach(async () => {
    const { term } = claude();
    const lit = (text: string | RegExp) => rung(term.getByText(text));
    const keys: [string, string, () => Promise<unknown>][] = [
      ['Up to the status row', KEY.up, () => lit(STATUS)],
      ['Enter opens the menu', KEY.enter, () => lit(RUN)],
      ['Escape closes the menu', KEY.escape, () => gone(term, RUN)],
      ['Right to the next button', KEY.right, () => lit(REVIEW)],
      ['Left to the status', KEY.left, () => lit(STATUS)],
      ['Down to the list', KEY.down, () => lit(NEWEST)],
      ['Enter opens the issue', KEY.enter, () => shown(term.getByText(BODY))],
      [
        'Escape leaves the issue',
        KEY.escape,
        () => shown(term.getByText(OLDER)),
      ],
    ];
    await shown(term.getByText(NEWEST), 30_000);
    await takeKeys(term, NEWEST);
    const times: Record<string, number[]> = {};
    for (let round = 0; round < ROUNDS; round += 1) {
      for (const [name, key, changed] of keys) {
        await sleep(MOUNT_MS);
        const started = performance.now();
        term.write(key);
        await changed();
        times[name] = [...(times[name] ?? []), performance.now() - started];
      }
      // The ring comes back a beat after the list.
      await lit(NEWEST);
    }
    for (const [name, all] of Object.entries(times)) {
      const sorted = [...all].sort((a, b) => a - b);
      medians[name] = Math.round(sorted[Math.floor(ROUNDS / 2)] ?? 0);
    }
  }, 60_000);

  /** The status row's keys, its menu's, and opening and leaving an issue. */
  test(`changes the screen within ${BUDGET_MS} ms`, () => {
    const slow = Object.entries(medians).filter(([, ms]) => ms >= BUDGET_MS);
    expect(Object.keys(medians)).toHaveLength(8);
    expect(slow).toEqual([]);
  });
});
