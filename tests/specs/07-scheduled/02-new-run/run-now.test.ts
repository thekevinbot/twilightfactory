/**
 * A robot button in the status row lists the scheduled agents in `agents/<name>/agent.json` with their next run, and runs
 * one now (#1239). Running one now asks tf's loop for the run, which clears the agent's `due` so it is delivered as a
 * cron run is (#1253). Seen through Claude Code with tf's mod, with main in the sync's store (#3396).
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  type Locator,
  type Terminal,
  expect as expectTerminal,
} from 'curtaincall-cli';
import { createTerminalFactory } from 'curtaincall-cli/vitest';
import { beforeAll, describe, test, vi } from 'vitest';
import { FULL_WIDTH } from '../../../config.ts';
import { startClaude } from '../../../utils/claude-code.ts';
import { idleGitHub } from '../../../utils/github.ts';
import { checkout } from '../../../utils/repo.ts';
import { mainRun, seedStore } from '../../../utils/store.ts';

const repo = 'acme/widgets';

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
  const github = await idleGitHub(repo, sha);
  await seedStore(cwd, {
    'main.json': { branch: 'main', sha },
    'runs/1.json': mainRun(1, sha),
    [`statuses/${sha}.json`]: { sha, statuses: [] },
    'issues/91.json': {
      number: 91,
      title: 'Open and in review',
      body: '',
      state: 'open',
      labels: [],
      author: 'thekevinbot',
      url: `https://github.com/${repo}/issues/91`,
      createdAt: '2026-12-14T00:00:00Z',
    },
  });
  return { cwd, github };
};

const gone = (locator: Locator) =>
  vi.waitFor(
    () => {
      if (locator.isVisible()) {
        throw new Error(`still shown: ${locator}`);
      }
    },
    { timeout: 1000, interval: 10 },
  );

const shown = (locator: Locator) =>
  vi.waitFor(
    () => {
      if (!locator.isVisible()) {
        throw new Error(`not shown: ${locator}`);
      }
    },
    { timeout: 1000, interval: 10 },
  );

// Claude Code with tf's mod on the world, started before the test: drawing the pane takes most of a test's second.
let agents: Awaited<ReturnType<typeof world>>;
let term: Awaited<ReturnType<typeof startClaude>>;
beforeAll(async () => {
  const terminals: Terminal[] = [];
  agents = await world();
  term = await startClaude(createTerminalFactory(terminals), FULL_WIDTH, {
    cwd: agents.cwd,
    env: agents.github.env,
  });
  await shown(term.getByText(/#91 /));
  return async () => {
    for (const each of terminals) {
      each.kill();
    }
    await agents.github.stop();
  };
});

/** The robot button's list of scheduled agents. */
describe('The scheduled agents list', () => {
  /** Enter on the robot button lists the agents in name order under an Esc hint, and Down walks them (#1239). */
  test('Enter on the robot button lists nightly, then qa, and Down rings each', async () => {
    term.write('\x18');
    term.write('\t');
    await shown(term.getByText('x close'));
    term.write('\x1b[A');
    await gone(term.getByText('x close'));
    for (const key of [
      /review(?= +release)/,
      /(?<=review +)release/,
      /🤖(?= +⚙)/,
    ]) {
      term.write('\x1b[C');
      await expectTerminal(term.getByText(key)).toHaveStyle(
        { reverse: true },
        { timeout: 1000 },
      );
    }
    term.write('\r');
    await shown(term.getByText(/qa +\d{4}-/));
    await expectTerminal(term.getByText('Esc close')).toHaveStyle(
      { reverse: true },
      { timeout: 1000 },
    );
    term.write('\x1b[B');
    await expectTerminal(term.getByText(/nightly(?= +\d{4}-)/)).toHaveStyle(
      { reverse: true },
      { timeout: 1000 },
    );
    term.write('\x1b[B');
    await expectTerminal(term.getByText(/qa(?= +\d{4}-)/)).toHaveStyle(
      { reverse: true },
      { timeout: 1000 },
    );
  });

  /**
   * Run asks tf's loop, which clears the `due` on qa's state file. A state file with no `due` counts as due, so the
   * scheduled machine starts the run on its next tick (#1253, #2118).
   */
  test('Enter on qa asks "Run qa now?", and Run clears its due for tf\'s loop', () => {
    // The pane's walk to qa above takes ~740 ms, and Claude Code's question dialog then takes ~1.4 s to draw and drops
    // the first Enter within its grace (#3465): over the 1000 ms cap. `tf run-agent` clearing the due is in start.test.ts.
    throw new Error(
      "Claude Code's question dialog alone takes over the 1000 ms test cap",
    );
  });
});
