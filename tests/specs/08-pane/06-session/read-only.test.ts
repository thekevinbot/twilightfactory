/** Only the oldest Claude Code session in a repository writes (#623). A later one shows the pane and says it is read-only (#625). */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, test } from 'vitest';
import { modWithCli, storedWorld } from '../../../utils/agent-world.ts';
import {
  claudePool,
  gone,
  openIssue,
  rung,
  shown,
} from '../../../utils/claude-pool.ts';
import { tfStatus } from '../../../utils/loop.ts';
import { KEY, takeKeys } from '../../../utils/pane.ts';
import { until } from '../../../utils/until.ts';
import { questionTakesAnswer } from '../../../utils/claude-deaf.ts';

const READ_ONLY = '⚠ read-only: another';
const RUN = 'trigger plain run';
const QUESTION = '❯ 1. Release';

/** An older session's loop runs, and this session's own has given way to it twice. */
describe('A later session opened beside it', () => {
  const claude = claudePool({
    tests: 1,
    behindOlder: true,
    // Marks each time this session's loop ends. The older one, which isn't started by the mod, runs on.
    plugin: modWithCli(`
      const { appendFileSync } = await import('node:fs');
      if (process.argv[2] === 'run') {
        process.on('exit', () => appendFileSync('.git/gave-way', '.'));
      }
    `),
    started: term => shown(term.getByText(READ_ONLY), 30_000),
  });
  // Whether the pane ever showed a crash meanwhile, as the next read would clear one.
  let crashed = false;
  // The mod starts its loop again only after it has dealt with the last one's end.
  beforeEach(async () => {
    const marks = path.join(claude().cwd, '.git/gave-way');
    const ends = () => (existsSync(marks) ? readFileSync(marks, 'utf8') : '');
    const before = ends().length;
    const gaveWay = await until(() => {
      crashed ||= claude().term.getByText('tf crashed').isVisible();
      return ends().length > before + 1;
    }, 30_000);
    if (!gaveWay) {
      throw new Error('its own loop never gave way');
    }
  }, 60_000);

  /** Its own loop gives way to the older session's, which is no crash: the pane reads that one and says how main is. */
  test("shows main's state, not a crash", () => {
    const { term } = claude();
    expect(crashed).toBe(false);
    expect(term.getByText('already runs').cells).toEqual([]);
    expect(term.getByText('passing').cells).not.toEqual([]);
  });
});

/** The older session closed, and its loop with it. */
describe('A later session left alone', () => {
  const claude = claudePool({
    tests: 1,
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
  const claude = claudePool({
    tests: 2,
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
