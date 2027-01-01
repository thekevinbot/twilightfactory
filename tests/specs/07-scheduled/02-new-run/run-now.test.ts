/**
 * A robot button in the status row lists the scheduled agents in `agents/<name>/agent.json` with their next run, and runs
 * one now (#1239). Running one now asks tf's loop for the run, which clears the agent's `due` so it is delivered as a
 * cron run is (#1253). Seen through Claude Code with tf's mod, with main in the sync's store (#3396).
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import {
  claudePerTest,
  gone,
  openIssue,
  repo,
  rung,
  shown,
} from '../../../utils/claude.ts';
import { checkout } from '../../../utils/repo.ts';
import { questionTakesAnswer } from '../../../utils/claude-deaf.ts';
import { timeLeft } from '../../../utils/until.ts';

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

// origin/main holds qa, daily at 03:00 UTC, nightly, daily at 22:00 UTC, and weekly, which is off. Each finished a run
// due at its latest fire, so none is due and the loop starts nothing on its own (#2868), except those in `dueNow`.
const world = async (...dueNow: string[]) => {
  const made = await checkout(repo);
  const { cwd } = made;
  for (const [name, hour, active] of [
    ['nightly', 22, true],
    ['qa', 3, true],
    ['weekly', 3, false],
  ] as const) {
    mkdirSync(path.join(cwd, 'agents', name), { recursive: true });
    writeFileSync(
      path.join(cwd, 'agents', name, 'agent.json'),
      JSON.stringify({ name, cron: `0 ${hour} * * *`, label: name, active }),
    );
    writeFileSync(path.join(cwd, 'agents', name, 'system.md'), `# ${name}\n`);
    if (dueNow.includes(name)) {
      continue;
    }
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
const DAY_MS = 24 * 60 * 60_000;

type Term = ReturnType<ReturnType<typeof claudePerTest>>['term'];

// Puts the keyboard on the robot button.
const toRobot = async (term: Term) => {
  await shown(term.getByText(/#91 /), HOOK_MS);
  term.write('\x18');
  term.write('\t');
  await shown(term.getByText('x close'), HOOK_MS);
  term.write('\x1b[A');
  await gone(term, 'x close');
  for (const key of [
    /review(?= +release)/,
    /(?<=review +)release/,
    /🤖(?= +⚙)/,
  ]) {
    term.write('\x1b[C');
    await rung(term.getByText(key), HOOK_MS);
  }
};

// Opens the list, goes down to qa and asks to run it.
const askToRunQa = async (term: Term) => {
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
  await questionTakesAnswer();
};

// An agent's next daily fire as the list shows it, with a circle that empties in quarters over the day before it.
const nextRun = (hour: number) => {
  const next = Date.parse(lastDaily(hour)) + DAY_MS;
  const face = ['○', '◔', '◑', '◕', '●'][
    Math.round(((next - Date.now()) / DAY_MS) * 4)
  ];
  const day = new Date(next).toISOString().slice(0, 10);
  return `${day} ${String(hour).padStart(2, '0')}:00 UTC +${face} \\d+[mh]\\b`;
};

/** The robot button's list of scheduled agents. */
describe('The scheduled agents list', () => {
  const claude = claudePerTest({ world: () => world() });

  // Each test starts with the keyboard on the robot button.
  beforeEach(() => toRobot(claude().term), 60_000);

  /**
   * Enter on the robot button lists the agents in name order under an Esc hint, and Down walks them (#1239). Each shows
   * its next fire in UTC with a clock to it (#2952), and an inactive one reads as off, as its cron starts nothing (#2347).
   */
  test('Enter on the robot button lists nightly and qa with their next runs and weekly as off, and Down rings each', async () => {
    const { term } = claude();
    term.write('\r');
    await shown(term.getByText(new RegExp(`nightly +${nextRun(22)}`)));
    await shown(term.getByText(new RegExp(`qa +${nextRun(3)}`)));
    await shown(term.getByText(/weekly +off\b/));
    await rung(term.getByText('Esc close'));
    term.write('\x1b[B');
    await rung(term.getByText(/nightly(?= +\d{4}-)/));
    term.write('\x1b[B');
    await rung(term.getByText(/qa(?= +\d{4}-)/));
  });

  /** The list covers the status row, so Escape goes back to the button it came from and not to the row's start (#1239). */
  test('Escape closes it, with the ring back on the robot button', async () => {
    const { term } = claude();
    term.write('\r');
    await rung(term.getByText('Esc close'));
    term.write('\x1b');
    await rung(term.getByText(/🤖(?= +⚙)/));
    await gone(term, 'Esc close');
  });

  /** Enter on qa in the list, which asks before it runs. */
  describe('Its question on qa', () => {
    beforeEach(() => askToRunQa(claude().term), 60_000);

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
        timeout: timeLeft(),
        interval: 10,
      });
      expect(due('nightly')).toBe(lastDaily(22));
    });
  });
});

/** An agent whose subagent still runs, which the loop can't tell from a state file that says complete (#2129). */
describe('Run now on an agent that is running', () => {
  // qa is due from the start, and the model never answers its subagent.
  const claude = claudePerTest({
    modelDelayMs: 600_000,
    world: () => world('qa'),
  });
  const complete = `${JSON.stringify({ state: 'complete', tries: 0, due: lastDaily(3) })}\n`;

  beforeEach(async () => {
    const { cwd, term } = claude();
    await vi.waitFor(
      () =>
        JSON.parse(readFileSync(stateFile(cwd, 'qa'), 'utf8')).state ===
          'working' || Promise.reject(new Error('qa has not started')),
      { timeout: HOOK_MS, interval: 25 },
    );
    writeFileSync(stateFile(cwd, 'qa'), complete);
    await toRobot(term);
    await askToRunQa(term);
  }, 60_000);

  /** A second run would work in the same worktree, so the state file keeps its `due` and the pane says why (#2129). */
  test('says so and leaves its state file alone', async () => {
    const { cwd, term } = claude();
    term.write('\r');
    await shown(term.getByText('tf: qa is already running'));
    expect(readFileSync(stateFile(cwd, 'qa'), 'utf8')).toBe(complete);
  });
});
