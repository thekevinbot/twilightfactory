/**
 * A robot button in the status row lists the scheduled agents in `agents/<name>/agent.json` with their next run, and runs
 * one now (#1239). Running one now asks tf's loop for the run, which clears the agent's `due` so it is delivered as a
 * cron run is (#1253). Seen through Claude Code with tf's mod, with main in the sync's store (#3396).
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout } from 'node:timers/promises';
import type { Locator } from 'curtaincall-cli';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import {
  claudePool,
  openIssue,
  repo,
  rung,
  shown,
} from '../../../utils/claude-pool.ts';
import { checkout } from '../../../utils/repo.ts';

// The last fire of `0 H * * *` at or before now, in UTC.
const lastDaily = (hour: number) => {
  const last = new Date();
  last.setUTCHours(hour, 0, 0, 0);
  if (last.getTime() > Date.now()) {
    last.setUTCDate(last.getUTCDate() - 1);
  }
  return last.toISOString();
};

const stateFile = (cwd: string, name: string) =>
  path.join(cwd, '.worktrees', `agent-${name}`, '.state/scheduled/agent.json');

// origin/main holds qa, daily at 03:00 UTC, and nightly, daily at 22:00 UTC. Each finished a run due at its latest fire,
// so neither is due and the loop starts nothing on its own (#2868).
const world = async () => {
  const made = await checkout(repo);
  const { cwd } = made;
  for (const [name, hour] of [
    ['nightly', 22],
    ['qa', 3],
  ] as const) {
    mkdirSync(path.join(cwd, 'agents', name), { recursive: true });
    writeFileSync(
      path.join(cwd, 'agents', name, 'agent.json'),
      JSON.stringify({ name, cron: `0 ${hour} * * *`, label: name }),
    );
    writeFileSync(path.join(cwd, 'agents', name, 'system.md'), `# ${name}\n`);
    mkdirSync(path.dirname(stateFile(cwd, name)), { recursive: true });
    writeFileSync(
      stateFile(cwd, name),
      `${JSON.stringify({ state: 'complete', tries: 0, due: lastDaily(hour) })}\n`,
    );
  }
  const git = (...args: string[]) =>
    execFileSync(
      'git',
      ['-c', 'user.name=tf', '-c', 'user.email=tf@example.com', ...args],
      { cwd, encoding: 'utf8' },
    ).trim();
  git('add', 'agents');
  git('commit', '-q', '-m', 'agents');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  const sha = git('rev-parse', 'HEAD');
  return { cwd, sha, files: openIssue(91, 'Open and in review') };
};

// How long a hook waits for one key to show; the hook itself has 60 s.
const HOOK_MS = 10_000;

const gone = (locator: Locator, timeout: number) =>
  vi.waitFor(
    () => {
      if (locator.isVisible()) {
        throw new Error(`still shown: ${locator}`);
      }
    },
    { timeout, interval: 10 },
  );

/** The robot button's list of scheduled agents. */
describe('The scheduled agents list', () => {
  const claude = claudePool({ tests: 2, world });

  // Each test starts with the keyboard on the robot button.
  beforeEach(async () => {
    const { term } = claude();
    await shown(term.getByText(/#91 /), HOOK_MS);
    term.write('\x18');
    term.write('\t');
    await shown(term.getByText('x close'), HOOK_MS);
    term.write('\x1b[A');
    await gone(term.getByText('x close'), HOOK_MS);
    for (const key of [
      /review(?= +release)/,
      /(?<=review +)release/,
      /🤖(?= +⚙)/,
    ]) {
      term.write('\x1b[C');
      await rung(term.getByText(key), HOOK_MS);
    }
  }, 60_000);

  /** Enter on the robot button lists the agents in name order under an Esc hint, and Down walks them (#1239). */
  test('Enter on the robot button lists nightly, then qa, and Down rings each', async () => {
    const { term } = claude();
    term.write('\r');
    await shown(term.getByText(/qa +\d{4}-/));
    await rung(term.getByText('Esc close'));
    term.write('\x1b[B');
    await rung(term.getByText(/nightly(?= +\d{4}-)/));
    term.write('\x1b[B');
    await rung(term.getByText(/qa(?= +\d{4}-)/));
  });

  /** Enter on qa in the list, which asks before it runs. */
  describe('Its question on qa', () => {
    // Claude Code draws a question 1.5 s after the last key, then drops an Enter for another 0.6 s (#3465).
    beforeEach(async () => {
      const { term } = claude();
      term.write('\r');
      // The ring can land before the agents are drawn, when Down has nowhere to go.
      await shown(term.getByText(/qa +\d{4}-/), HOOK_MS);
      await rung(term.getByText('Esc close'), HOOK_MS);
      term.write('\x1b[B');
      await rung(term.getByText(/nightly(?= +\d{4}-)/), HOOK_MS);
      term.write('\x1b[B');
      await rung(term.getByText(/qa(?= +\d{4}-)/), HOOK_MS);
      term.write('\r');
      await shown(term.getByText('Run qa now?'), HOOK_MS);
      await setTimeout(800);
    }, 60_000);

    /**
     * Run asks tf's loop, which clears the `due` on qa's state file. A state file with no `due` counts as due, so the
     * scheduled machine starts the run on its next tick (#1253, #2118).
     */
    test('asks "Run qa now?", and Run clears its due for tf\'s loop', async () => {
      const { cwd, term } = claude();
      const due = (name: string) =>
        JSON.parse(readFileSync(stateFile(cwd, name), 'utf8')).due;
      expect(term.getByText('Run qa now?').isVisible()).toBe(true);
      expect(due('qa')).toBe(lastDaily(3));
      term.write('\r');
      await vi.waitFor(() => expect(due('qa')).toBeUndefined(), {
        timeout: 900,
        interval: 10,
      });
      expect(due('nightly')).toBe(lastDaily(22));
    });
  });
});
