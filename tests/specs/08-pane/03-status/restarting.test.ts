/**
 * tf's loop ends when a merge rebuilds tf, and the mod starts it again. The pane treats that gap as a restart and not
 * as a crash (#1278).
 */
// biome-ignore lint/plugin: tf hides a new loop's failed reads for five seconds, and only time ends that.
import { setTimeout as sleep } from 'node:timers/promises';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from 'vitest';
import { modWithCli, storedWorld } from '../../../utils/agent-world.ts';
import {
  bootClaude,
  claudePerTest,
  gone,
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

/** tf's loop says it is exiting on new code, and goes on answering the pane until a file named `ended` is there. */
describe('A tf that still answers as it exits', () => {
  const claude = claudePerTest({
    plugin: modWithCli(
      `import { existsSync } from 'node:fs';
if (process.argv[2] === 'run' && !existsSync('ended')) {
  const write = process.stdout.write.bind(process.stdout);
  process.stdout.write = (text, ...rest) =>
    write(String(text).replace('changed: loop\\n', '$&tf: exiting: its code changed\\n'), ...rest);
  // Ends with 0 at once: a plain exit waits for the store's threads.
  setInterval(() => existsSync('ended') && process.execve('/bin/true', ['true']), 10);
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

  /** The new loop, once it has started. */
  describe('and is up again', () => {
    beforeEach(async () => {
      const { cwd, term } = claude();
      await shown(term.getByText(RESTARTING), 10_000);
      writeFileSync(path.join(cwd, 'ended'), '');
      await gone(term, RESTARTING).catch(() => undefined);
    }, 60_000);

    /** A line that stayed would have Kevin wait for a tf that already runs (#3396). */
    test('no longer shows it, and still shows the issues', () => {
      const { term } = claude();
      expect(term.getByText(RESTARTING).isVisible()).toBe(false);
      expect(term.getByText(ROW).isVisible()).toBe(true);
    });
  });
});
