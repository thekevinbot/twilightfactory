/**
 * What the pane says when tf itself breaks. The status row carries a short fixed label (#694, #835) and the error's
 * own words stay in the ERROR rows under the list, cut to fit (#839), so Kevin can tell a broken tf from a quiet one.
 */
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { modWithCli, storedWorld } from '../../../utils/agent-world.ts';
import {
  claudePerTest,
  gone,
  openIssue,
  sharedClaude,
  shown,
} from '../../../utils/claude.ts';
import { until } from '../../../utils/until.ts';

const START_MS = 15_000;
const world = storedWorld(openIssue(91, 'Newest issue'));

// Waits in the hook, and leaves saying what never showed to the test.
const settled = (locator: Parameters<typeof shown>[0]) =>
  shown(locator, START_MS).catch(() => undefined);

type Claude = ReturnType<ReturnType<typeof claudePerTest>>;

const rowOf = ({ term }: Claude, text: string) =>
  term.getByText(text).cells[0]?.row ?? -1;

/** tf's loop dies on start, as it does on a half-written build. */
describe('A tf that crashes', () => {
  const claude = sharedClaude({
    world,
    plugin: modWithCli(
      `if (process.argv[2] === 'run') { throw new Error('boom mid-rebuild ' + 'x'.repeat(2000) + ' TAIL'); }`,
    ),
    started: term => settled(term.getByText('boom mid-rebuild')),
  });

  /** The label is in the status row and the error's line is below it, under ERROR (#835, #839). */
  test('shows "tf crashed", with its error only in the error rows', () => {
    expect(claude().term.getByText('tf crashed').isVisible()).toBe(true);
    expect(rowOf(claude(), 'ERROR')).toBeGreaterThan(
      rowOf(claude(), 'tf crashed'),
    );
    expect(rowOf(claude(), 'boom mid-rebuild')).toBeGreaterThanOrEqual(
      rowOf(claude(), 'ERROR'),
    );
  });

  /** A long message, its stack and Node's version line would push the issues off the pane (#694, #839). */
  test('cuts a long error, and leaves out its stack and Node’s version', () => {
    const { term } = claude();
    expect(term.getByText('boom mid-rebuild').isVisible()).toBe(true);
    for (const noise of ['TAIL', 'at file:', 'Node.js v']) {
      expect(term.getByText(noise).isVisible(), noise).toBe(false);
    }
  });
});

/** tf's loop crashes until its build is whole again. */
describe('A tf that crashed and works again', () => {
  const plugin = modWithCli(
    `const { existsSync } = await import('node:fs');
if (process.argv[2] === 'run' && existsSync(new URL('broken', import.meta.url))) { throw new Error('boom mid-rebuild'); }`,
  );
  const broken = path.join(plugin, '../dist/broken');
  writeFileSync(broken, '');
  let crashed = false;
  const claude = claudePerTest({
    world,
    plugin,
    started: async term => {
      await settled(term.getByText('tf crashed'));
      crashed = term.getByText('tf crashed').isVisible();
      rmSync(broken);
      await settled(term.getByText(/#91 /));
    },
  });

  /** The mod starts the loop again by itself, and the failure goes with the next good read (#839). */
  test('draws the issues again and drops the failure', () => {
    const { term } = claude();
    expect(crashed).toBe(true);
    expect(term.getByText(/#91 /).isVisible()).toBe(true);
    for (const text of ['tf crashed', 'ERROR', 'boom mid-rebuild']) {
      expect(term.getByText(text).isVisible(), text).toBe(false);
    }
  });
});

/** tf's loop dies on every start, and notes when each one was. */
describe('A tf that crashes again and again', () => {
  // The kernel's time for each start, in hundredths of a second. A clock read by the loop itself is late by as long as
  // node took to come up, which under load differs from start to start by more than the test allows.
  const plugin = modWithCli(
    `const { appendFileSync, readFileSync } = await import('node:fs');
if (process.argv[2] === 'run') {
  const started = readFileSync('/proc/self/stat', 'utf8').split(' ')[21] * 10;
  appendFileSync(new URL('starts', import.meta.url), started + ' ');
  throw new Error('boom');
}`,
  );
  const noted = path.join(plugin, '../dist/starts');
  const starts = () =>
    existsSync(noted)
      ? readFileSync(noted, 'utf8').trim().split(' ').map(Number)
      : [];
  claudePerTest({
    world,
    plugin,
    started: () => until(() => starts().length > 3, 10_000),
  });

  /**
   * Most crashes are over in a moment, as when a build is half written, and the pane used to stay broken for five seconds
   * after each. One that lasts waits longer each time, so tf doesn't start node over and over (#3396).
   */
  test('starts again within moments, and then waits longer each time', () => {
    expect(starts().length).toBeGreaterThan(3);
    const [first = 0, second = 0, third = 0, fourth = 0] = starts();
    // A quarter, a half and a whole second, less what the kernel rounds off.
    expect(second - first).toBeGreaterThan(200);
    expect(third - second).toBeGreaterThan(450);
    expect(fourth - third).toBeGreaterThan(950);
  });
});

/** tf's loop runs and takes the pane's question, and never answers it. */
describe('A tf that hangs', () => {
  const claude = claudePerTest({
    world,
    env: { TF_STATE_TIMEOUT_MS: '300' },
    plugin: modWithCli(
      `if (process.argv[2] === 'run') {
  const { mkdirSync } = await import('node:fs');
  const { createServer } = await import('node:net');
  const dir = process.env.XDG_RUNTIME_DIR + '/twilightfactory';
  mkdirSync(dir, { recursive: true });
  createServer(() => {}).listen(dir + '/acme-widgets.sock');
  await new Promise(() => {});
}`,
    ),
    started: term => settled(term.getByText('tf timed out')),
  });

  /** A hang has a label of its own, so Kevin knows tf is stuck, not broken (#835). */
  test('shows "tf timed out", with the detail in the error rows', () => {
    expect(claude().term.getByText('tf timed out').isVisible()).toBe(true);
    expect(claude().term.getByText('tf crashed').isVisible()).toBe(false);
    expect(rowOf(claude(), 'ERROR')).toBeGreaterThan(
      rowOf(claude(), 'tf timed out'),
    );
  });
});

/** The process that reads GitHub dies on its first start; the loop beside it is fine. */
describe('A tf whose reads of GitHub crashed', () => {
  const claude = claudePerTest({
    world,
    env: { TF_REFRESH_MS: '500' },
    plugin: modWithCli(
      `const { existsSync, writeFileSync } = await import('node:fs');
const crashed = new URL('crashed', import.meta.url);
if (process.argv[2] === 'sync' && !existsSync(crashed)) { writeFileSync(crashed, ''); throw new Error('boom'); }`,
    ),
    // The store holds no release to start with, so one is due only once GitHub is read.
    started: term => settled(term.getByText('release due')),
  });

  /** Without it the pane would go on showing what GitHub held when the reads stopped. Once they work, no failure stays. */
  test('reads GitHub again, and shows no failure', async () => {
    const { term } = claude();
    expect(term.getByText('release due').isVisible()).toBe(true);
    await gone(term, 'tf crashed');
  });
});

/** The process that reads GitHub dies on every start, as on a broken build of its part of tf. */
describe('A tf whose reads of GitHub keep crashing', () => {
  const claude = claudePerTest({
    world,
    plugin: modWithCli(
      `if (process.argv[2] === 'sync') { throw new Error('boom in the sync'); }`,
    ),
    started: async term => {
      await settled(term.getByText(/#91 /));
      await settled(term.getByText('boom in the sync'));
    },
  });

  /** The loop still answers, so the pane would show a list that never changes again, and look like a quiet repository (#3396). */
  test('shows "tf crashed" with the reason under ERROR, and keeps the issues', () => {
    const { term } = claude();
    for (const text of ['tf crashed', 'ERROR', 'boom in the sync', /#91 /]) {
      expect(term.getByText(text).isVisible(), String(text)).toBe(true);
    }
  });
});
