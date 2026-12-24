/** Only the oldest Claude Code session in a repository writes (#623). A later one shows the pane and says it is read-only (#625). */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, test } from 'vitest';
import { modWithCli, storedWorld } from '../../../utils/agent-world.ts';
import {
  claudePerTest,
  gone,
  openIssue,
  rung,
  shown,
} from '../../../utils/claude.ts';
import { tfStatus } from '../../../utils/loop.ts';
import { KEY, takeKeys } from '../../../utils/pane.ts';
import { until } from '../../../utils/until.ts';
import { questionTakesAnswer } from '../../../utils/claude-deaf.ts';

const READ_ONLY = '⚠ read-only: another';
const RUN = 'trigger plain run';
const QUESTION = '❯ 1. Release';

/** An older session's loop runs, and this session has read it several times since it opened. */
describe('A later session opened beside it', () => {
  const claude = claudePerTest({
    behindOlder: true,
    world: storedWorld(openIssue(91, 'Newest issue')),
    // Marks each start of a tf process of this session's. The older one isn't started by the mod.
    plugin: modWithCli(`
      const { appendFileSync } = await import('node:fs');
      appendFileSync('.git/started-' + process.argv[2], '.');
    `),
    started: term => shown(term.getByText(READ_ONLY), 30_000),
  });
  // Whether the pane ever showed a crash meanwhile, as the next read would clear one.
  let crashed = false;
  // Each change it shows is a read of its own from the older session's loop.
  const showsChange = async (title: string) => {
    const { seed, term } = claude();
    await seed(openIssue(91, title));
    const drawn = await until(() => {
      crashed ||= term.getByText('tf crashed').isVisible();
      return term.getByText(title).isVisible();
    }, 15_000);
    if (!drawn) {
      throw new Error(`never showed "${title}"`);
    }
  };
  beforeEach(async () => {
    await showsChange('First change');
    await showsChange('Second change');
    await showsChange('Third change');
  }, 60_000);

  /** The older session's loop answers for this one too, which is no crash: the pane reads it and says how main is. */
  test("shows main's state, not a crash", () => {
    const { term } = claude();
    expect(crashed).toBe(false);
    expect(term.getByText('already runs').cells).toEqual([]);
    expect(term.getByText('passing').cells).not.toEqual([]);
  });

  /**
   * It used to start a loop every few seconds, which found the older one and ended. Each open session cost two starts of
   * node every time, on a machine that runs short (#3396).
   */
  test('starts no loop of its own, and reads GitHub in one process', () => {
    const starts = (command: string) => {
      const marks = path.join(claude().cwd, `.git/started-${command}`);
      return existsSync(marks) ? readFileSync(marks, 'utf8').length : 0;
    };
    expect(starts('run')).toBe(0);
    expect(starts('sync')).toBe(1);
  });

  /** It used to look at the older session's loop every five seconds, so two panes side by side showed different lists (#3396). */
  test('draws a change as soon as the older one does', async () => {
    const { seed, term } = claude();
    await seed(openIssue(91, 'Fourth change'));
    await shown(term.getByText('Fourth change'));
  });
});

/** The older session closed, and its loop with it. */
describe('A later session left alone', () => {
  const claude = claudePerTest({
    behindOlder: true,
    started: term => shown(term.getByText(READ_ONLY), 30_000),
  });
  beforeEach(async () => {
    const { closeOlder, term } = claude();
    closeOlder();
    // Its own loop tries again every few seconds.
    await until(() => !term.getByText(READ_ONLY).isVisible(), 30_000);
  }, 60_000);

  /** Kevin should not have to restart it to act from it, and with no loop at all tf would stop. */
  test('takes over: it runs the loop and may write', async () => {
    const { cwd, env, term } = claude();
    expect(await tfStatus(cwd, env)).toMatch(/^State: \S+/m);
    expect(term.getByText(READ_ONLY).cells).toEqual([]);
    expect(term.getByText('passing').cells).not.toEqual([]);
  });
});

/** An older session is open in the checkout. Main passes and is due a release, and the keyboard is on main's status. */
describe('A later session', () => {
  const claude = claudePerTest({
    behindOlder: true,
    world: storedWorld(openIssue(91, 'Newest issue')),
    gitHub: {
      released: {
        tag: 'v2026.11.01-aaaaaaa',
        commits: 3,
        files: ['src/index.ts'],
      },
    },
    // The row cuts the rest off.
    started: term => shown(term.getByText(READ_ONLY), 30_000),
  });
  beforeEach(async () => {
    const { term } = claude();
    await shown(term.getByText('#91 Newest issue'), 30_000);
    await shown(term.getByText('release due'), 30_000);
    await takeKeys(term, '#91 Newest issue');
    term.write(KEY.up);
    await rung(term.getByText('passing'));
  }, 60_000);

  /** The older session starts main's tests, so a second run would only cost the runners (#625). */
  test('starts no run on main', async () => {
    const { github, term } = claude();
    term.write(KEY.enter);
    await rung(term.getByText(RUN));
    term.write(KEY.enter);
    // A toast wraps.
    await shown(term.getByText("tf: couldn't start a plain run:"));
    await shown(term.getByText('read-only: another session is active'));
    expect(await github.writes()).toEqual([]);
  });

  /** A release can't be taken back, so even one Kevin confirms waits for the session that may write (#625). */
  describe('with the release question open', () => {
    beforeEach(async () => {
      const { term } = claude();
      term.write(KEY.right);
      await rung(term.getByText(/review(?= +release)/));
      term.write(KEY.right);
      await rung(term.getByText('release due'));
      term.write(KEY.enter);
      // Claude Code holds a question back for over a second after a key.
      await shown(term.getByText(QUESTION), 10_000);
      await questionTakesAnswer();
    }, 60_000);

    /** It names the reason, so Kevin knows to go to the other session. */
    test('cuts no release once Kevin confirms', async () => {
      const { github, term } = claude();
      term.write(KEY.enter);
      await gone(term, QUESTION);
      await shown(term.getByText(/tf: no release: read-only/));
      expect(await github.writes()).toEqual([]);
    });
  });
});
