/** An issue opened from the pane while the tf command that reads it crashes, as it did while tf was being rebuilt (#704). */
import { rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, test } from 'vitest';
import { modWithCli, storedWorld } from '../../../utils/agent-world.ts';
import { claudePool, openIssue, shown } from '../../../utils/claude-pool.ts';
import { KEY, takeKeys } from '../../../utils/pane.ts';

const ROW = '#91 Draw markdown';
const BODY = 'Last line of the body';
const START_MS = 15_000;
const world = storedWorld(openIssue(91, 'Draw markdown', { body: BODY }));

type Claude = ReturnType<ReturnType<typeof claudePool>>;

// Waits in the hook, and leaves saying what never showed to the test.
const settled = (locator: Parameters<typeof shown>[0]) =>
  shown(locator, START_MS).catch(() => undefined);

const openCrashed = async ({ term }: Claude) => {
  await shown(term.getByText(ROW), START_MS);
  await takeKeys(term, ROW);
  term.write(KEY.enter);
  await settled(term.getByText('tf crashed'));
};

/** The command crashes every time. */
describe('An issue tf crashes on', () => {
  const claude = claudePool({
    tests: 1,
    world,
    plugin: modWithCli(
      "if (process.argv[2] === 'issue') { throw new Error('boom on issue'); }",
    ),
  });
  beforeEach(() => openCrashed(claude()), 60_000);

  /** The view keeps a short fixed label: the raw error and Node's version line are noise in its place (#704). */
  test('shows "tf crashed", not the error', () => {
    const { term } = claude();
    expect(term.getByText('Esc back').isVisible()).toBe(true);
    expect(term.getByText('tf crashed').isVisible()).toBe(true);
    for (const noise of ['boom on issue', 'Node.js v']) {
      expect(term.getByText(noise).isVisible(), noise).toBe(false);
    }
  });
});

/** The command crashes until tf's build is whole again. */
describe('An issue tf crashed on and can read again', () => {
  const plugin = modWithCli(
    `const { existsSync } = await import('node:fs');
if (process.argv[2] === 'issue' && existsSync(new URL('broken', import.meta.url))) { throw new Error('boom mid-rebuild'); }`,
  );
  const broken = path.join(plugin, '../dist/broken');
  writeFileSync(broken, '');
  let crashed = false;
  const claude = claudePool({
    tests: 1,
    world,
    env: { TF_REFRESH_MS: '500' },
    plugin,
  });
  beforeEach(async () => {
    await openCrashed(claude());
    crashed = claude().term.getByText('tf crashed').isVisible();
    rmSync(broken);
    await settled(claude().term.getByText(BODY));
  }, 60_000);

  /** The view kept the crash after tf came back, until Kevin opened the issue again (#734). */
  test('draws the issue by itself', () => {
    const { term } = claude();
    expect(crashed).toBe(true);
    expect(term.getByText(BODY).isVisible()).toBe(true);
    expect(term.getByText('tf crashed').isVisible()).toBe(false);
  });
});
