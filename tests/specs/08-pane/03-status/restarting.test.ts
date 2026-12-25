/**
 * tf's loop ends when a merge rebuilds tf, and the mod starts it again. The pane treats that gap as a restart and not
 * as a crash (#1278).
 */
// biome-ignore lint/plugin: tf hides a new loop's failed reads for five seconds, and only time ends that.
import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { modWithCli, storedWorld } from '../../../utils/agent-world.ts';
import {
  bootClaude,
  claudePerTest,
  openIssue,
  shown,
} from '../../../utils/claude.ts';
import { tfBuild } from '../../../utils/tf-build.ts';

const ROW = '#91 Newest issue';
const RESTARTING = 'tf restarting: its code changed';

/** tf is rebuilt while Claude Code runs, and the new loop takes longer to start than the test lasts. */
describe('A tf that was rebuilt', () => {
  let claude: Awaited<ReturnType<typeof bootClaude>>;
  beforeAll(async () => {
    const build = tfBuild();
    claude = await bootClaude({
      plugin: build.mod,
      // Wide enough that the status row doesn't cut the label.
      columns: 220,
      env: { TF_REFRESH_MS: '50' },
      world: storedWorld(openIssue(91, 'Newest issue')),
    });
    await shown(claude.term.getByText(ROW));
    build.rebuild(
      "if (process.argv[2] === 'run') { await new Promise(resolve => setTimeout(resolve, 600_000)); }",
    );
    await shown(claude.term.getByText(RESTARTING)).catch(() => undefined);
    // For its first five seconds a loop's failed reads show nothing anyway, so this outlasts them.
    await sleep(3000);
  }, 60_000);
  afterAll(() => claude?.purge(), 60_000);

  /** An error there would send Kevin looking for a fault, and an empty list would hide his issues, for a few seconds' wait. */
  test('shows that tf is restarting, keeps the issues, and shows no error', () => {
    const { term } = claude;
    expect(term.getByText(RESTARTING).isVisible()).toBe(true);
    expect(term.getByText(ROW).isVisible()).toBe(true);
    for (const wrong of ['ERROR', 'tf crashed', 'did not answer']) {
      expect(term.getByText(wrong).isVisible(), wrong).toBe(false);
    }
  });
});

/** tf's loop says it is exiting on new code, and goes on answering the pane for a while as it winds down. */
describe('A tf that still answers as it exits', () => {
  const claude = claudePerTest({
    plugin: modWithCli(
      `if (process.argv[2] === 'run') {
  const write = process.stdout.write.bind(process.stdout);
  process.stdout.write = (text, ...rest) =>
    write(String(text).replace('changed: loop\\n', '$&tf: exiting: its code changed\\n'), ...rest);
}`,
    ),
    // Wide enough that the status row doesn't cut the label.
    columns: 220,
    world: storedWorld(openIssue(91, 'Newest issue')),
    started: term => shown(term.getByText(ROW), 30_000),
  });

  /**
   * An answer that came after the loop said it was exiting took the restart off the pane, which then showed nothing of
   * it until the new loop was up (#3396).
   */
  test('shows that tf is restarting', async () => {
    await shown(claude().term.getByText(RESTARTING));
  });
});
