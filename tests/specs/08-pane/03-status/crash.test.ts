/**
 * What the pane says when tf itself breaks. The status row carries a short fixed label (#694, #835) and the error's
 * own words stay in the ERROR rows under the list, cut to fit (#839), so Kevin can tell a broken tf from a quiet one.
 */
import { rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, test, vi } from 'vitest';
import { modWithCli, storedWorld } from '../../../utils/agent-world.ts';
import { claudePool, openIssue, shown } from '../../../utils/claude-pool.ts';

const START_MS = 15_000;
const world = storedWorld(openIssue(91, 'Newest issue'));

// Waits in the hook, and leaves saying what never showed to the test.
const settled = (locator: Parameters<typeof shown>[0]) =>
  shown(locator, START_MS).catch(() => undefined);

type Claude = ReturnType<ReturnType<typeof claudePool>>;

const rowOf = ({ term }: Claude, text: string) =>
  term.getByText(text).cells[0]?.row ?? -1;

/** tf's loop dies on start, as it does on a half-written build. */
describe('A tf that crashes', () => {
  const claude = claudePool({
    tests: 2,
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
  const claude = claudePool({
    tests: 1,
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
    for (const gone of ['tf crashed', 'ERROR', 'boom mid-rebuild']) {
      expect(term.getByText(gone).isVisible(), gone).toBe(false);
    }
  });
});

/** tf's loop runs and takes the pane's question, and never answers it. */
describe('A tf that hangs', () => {
  const claude = claudePool({
    tests: 1,
    world,
    env: { TF_STATE_TIMEOUT_MS: '1000' },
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
  const claude = claudePool({
    tests: 1,
    world,
    env: { TF_REFRESH_MS: '500' },
    plugin: modWithCli(
      `const { existsSync, writeFileSync } = await import('node:fs');
const crashed = new URL('crashed', import.meta.url);
if (process.argv[2] === 'sync' && !existsSync(crashed)) { writeFileSync(crashed, ''); throw new Error('boom'); }`,
    ),
    started: async term => {
      await settled(term.getByText(/#91 /));
      // GitHub has no issue #91, so a read of it takes the issue off the pane.
      await vi
        .waitFor(
          () => {
            if (term.getByText(/#91 /).isVisible()) {
              throw new Error('GitHub was not read');
            }
          },
          { timeout: START_MS, interval: 10 },
        )
        .catch(() => undefined);
    },
  });

  /** Without it the pane would go on showing what GitHub held when the reads stopped, with nothing to say so. */
  test('reads GitHub again', () => {
    expect(
      claude()
        .term.getByText(/passing/)
        .isVisible(),
    ).toBe(true);
    expect(claude().term.getByText(/#91 /).isVisible()).toBe(false);
  });
});
