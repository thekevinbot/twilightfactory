/**
 * tf's loop runs the scheduled machine for each agent in agents/<name>/ and starts its runs through the agent machine
 * (#1125, packages/state-machines/scheduled/README.md). Each spec runs `tf run` on a repo with agents on origin/main and
 * a seeded store, then reads what the loop did to the agent's worktree and its journal (#2370, #3396).
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { mainRun } from '../../../utils/store.ts';
import { startTrain, warmTrain, trainStore } from '../../../utils/train.ts';
import { git, trainCheckout } from '../../../utils/train-git.ts';

const repo = 'acme/widgets';
warmTrain(repo);
const STATE_FILE = '.state/scheduled/agent.json';
// Fires once a year, so a spec knows the fire a new run answers.
const YEARLY = '0 0 1 1 *';
const YEAR = new Date().getUTCFullYear();
const DUE = `${YEAR}-01-01T00:00:00.000Z`;
const LAST_YEAR = `${YEAR - 1}-01-01T00:00:00.000Z`;

const waitFor = async <T>(
  read: () => T,
  done: (value: T) => boolean,
  ms = 800,
) => {
  const deadline = Date.now() + ms;
  let value = read();
  while (!done(value) && Date.now() < deadline) {
    await new Promise(resolve => {
      setTimeout(resolve, 25);
    });
    value = read();
  }
  return value;
};

// A checkout whose origin/main holds each agent's folder.
const repoWith = async (agents: Record<string, object>) => {
  const checkout = await trainCheckout(repo, []);
  const { cwd } = checkout;
  for (const [name, config] of Object.entries(agents)) {
    mkdirSync(path.join(cwd, 'agents', name), { recursive: true });
    writeFileSync(
      path.join(cwd, 'agents', name, 'agent.json'),
      JSON.stringify({ name, label: name, ...config }),
    );
    writeFileSync(
      path.join(cwd, 'agents', name, 'system.md'),
      `The ${name} agent.\n`,
    );
  }
  git(cwd, 'add', 'agents');
  git(cwd, 'commit', '-q', '-m', 'agents');
  git(cwd, 'push', '-q', 'origin', 'HEAD:main');
  git(cwd, 'fetch', '-q', 'origin');
  return { ...checkout, main: git(cwd, 'rev-parse', 'HEAD') };
};

const worktree = (cwd: string, name: string) =>
  path.join(cwd, '.worktrees', `agent-${name}`);

const stateOf = (cwd: string, name: string) => {
  const file = path.join(worktree(cwd, name), STATE_FILE);
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : undefined;
};

// Whether tf asked the mod to start the agent `name`.
const started = (loop: { starts: () => object[] }, name: string) =>
  loop.starts().some(request => (request as { name?: string }).name === name);

// `tf run-agent <name> --json`'s answer, or undefined while the loop's socket isn't listening yet.
const askToRun = (cwd: string, env: Record<string, string>, name: string) => {
  try {
    return JSON.parse(
      execFileSync('tf', ['run-agent', name, '--json'], {
        cwd,
        env: { ...process.env, ...env },
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }),
    );
  } catch {
    // The loop's socket isn't listening yet.
  }
};

// What an earlier run left behind: its worktree on agent-<name> from main, and its state file.
const ranBefore = (cwd: string, name: string, state: object) => {
  const dir = worktree(cwd, name);
  git(
    cwd,
    'worktree',
    'add',
    '-q',
    '--no-track',
    dir,
    '-b',
    `agent-${name}`,
    'origin/main',
  );
  mkdirSync(path.dirname(path.join(dir, STATE_FILE)), { recursive: true });
  writeFileSync(path.join(dir, '.state', '.gitignore'), '*\n');
  writeFileSync(path.join(dir, STATE_FILE), JSON.stringify(state));
};

/** Agents on origin/main with a yearly cron, so their first run answers this year's 1 January fire. */
describe('A scheduled agent’s new run', () => {
  /**
   * Each run gets its own worktree and branch, and the state file records which cron fire it answers, so that fire isn't
   * run twice. `disabled` lets an agent stay in the repo without running: it must not reach the schedule at all.
   */
  test('A new agent starts a run on agent-<name> from main with the fire it answers, and a disabled agent gets none', async () => {
    const checkout = await repoWith({
      qa: { cron: YEARLY },
      off: { cron: YEARLY, disabled: true },
    });
    const loop = await startTrain(checkout, trainStore(checkout, []));
    const { cwd } = checkout;
    expect(
      await waitFor(
        () => stateOf(cwd, 'qa'),
        state => state?.due === DUE,
      ),
    ).toMatchObject({ due: DUE });
    expect(git(worktree(cwd, 'qa'), 'rev-parse', '--abbrev-ref', 'HEAD')).toBe(
      'agent-qa',
    );
    expect(git(worktree(cwd, 'qa'), 'rev-parse', 'HEAD')).toBe(checkout.main);
    expect(await waitFor(() => started(loop, 'qa'), Boolean)).toBe(true);
    expect(existsSync(worktree(cwd, 'off'))).toBe(false);
  });

  /** A new fire moves the worktree to the latest main, so each run sees current code and not the last run's base. */
  test('A fire since the last run starts a new run from the latest main', async () => {
    const checkout = await repoWith({ qa: { cron: YEARLY } });
    const { cwd } = checkout;
    ranBefore(cwd, 'qa', { state: 'complete', tries: 1, due: LAST_YEAR });
    git(cwd, 'commit', '-q', '--allow-empty', '-m', 'later');
    git(cwd, 'push', '-q', 'origin', 'HEAD:main');
    git(cwd, 'fetch', '-q', 'origin');
    const main = git(cwd, 'rev-parse', 'HEAD');
    await startTrain(checkout, trainStore({ ...checkout, main }, []));
    expect(
      await waitFor(
        () => stateOf(cwd, 'qa'),
        state => state?.due === DUE,
      ),
    ).toMatchObject({ due: DUE });
    expect(git(worktree(cwd, 'qa'), 'rev-parse', 'HEAD')).toBe(main);
  });

  /** Under trains tf runs no tests on main (#1924), so its last run is stale and main counts as passing (#1956). */
  test("Under trains, a fire runs even when main's last tests run failed", async () => {
    const checkout = await repoWith({ qa: { cron: YEARLY } });
    await startTrain(checkout, {
      ...trainStore(checkout, []),
      'runs/1.json': mainRun(1, checkout.main, { conclusion: 'failure' }),
    });
    expect(
      await waitFor(
        () => stateOf(checkout.cwd, 'qa'),
        state => state?.due === DUE,
      ),
    ).toMatchObject({ due: DUE });
  });

  /**
   * One scheduled agent whose step fails, here on a cron that doesn't parse, leaves the others to run (#1598). The bad
   * agent's error is reported and it gets no worktree; the good agent still gets its run, so one broken agent.json can't
   * stop every schedule.
   */
  test('A scheduled agent whose step fails leaves the other scheduled agents to run', async () => {
    const checkout = await repoWith({
      bad: { cron: 'not a cron' },
      good: { cron: '0 * * * *' },
    });
    const loop = await startTrain(checkout, trainStore(checkout, []));
    const { cwd } = checkout;
    expect(
      await waitFor(
        () => stateOf(cwd, 'good'),
        state => state?.due !== undefined,
      ),
    ).toMatchObject({
      due: expect.any(String),
    });
    const errors = await waitFor(
      () =>
        new Set(
          loop
            .output()
            .split('\n')
            .filter(line => line.startsWith('tf: scheduled agents: ')),
        ),
      lines => lines.size > 0,
    );
    expect(errors.size).toBe(1);
    expect(existsSync(worktree(cwd, 'bad'))).toBe(false);
  });

  /**
   * `tf run-agent` still runs an inactive agent once, so Kevin can watch one run without turning its cron on (#2347). An
   * agent that never ran gets its worktree and its run.
   */
  test('Run now starts one run of an inactive agent, even one that never ran', async () => {
    const checkout = await repoWith({ qa: { cron: YEARLY, active: false } });
    const loop = await startTrain(checkout, trainStore(checkout, []));
    const { cwd } = checkout;
    const runAgent = () => askToRun(cwd, loop.env, 'qa');
    expect(await waitFor(runAgent, answer => answer !== undefined)).toEqual({
      queued: true,
      message: "qa runs on tf's next tick",
    });
    expect(
      await waitFor(
        () => stateOf(cwd, 'qa'),
        state => state?.due === DUE,
      ),
    ).toMatchObject({ due: DUE });
    expect(await waitFor(() => started(loop, 'qa'), Boolean)).toBe(true);
  });

  /**
   * The loop clears the agent's `due` and its scheduled machine starts the run, and the command prints the loop's answer
   * for the mod's toast. A name with no agent changes nothing and says so.
   */
  test("tf run-agent runs an agent that already ran, and prints the loop's answer", async () => {
    const checkout = await repoWith({ nightly: { cron: '0 3 * * *' } });
    const { cwd } = checkout;
    const NEXT = `${YEAR + 1}-12-01T03:00:00.000Z`;
    ranBefore(cwd, 'nightly', { state: 'complete', tries: 1, due: NEXT });
    const loop = await startTrain(checkout, trainStore(checkout, []));
    expect(
      await waitFor(
        () => askToRun(cwd, loop.env, 'nightly'),
        answer => answer !== undefined,
      ),
    ).toEqual({
      queued: true,
      message: "nightly runs on tf's next tick",
    });
    expect(await waitFor(() => started(loop, 'nightly'), Boolean)).toBe(true);
    expect(stateOf(cwd, 'nightly')?.due).not.toBe(NEXT);
    expect(askToRun(cwd, loop.env, 'ghost')).toEqual({
      queued: false,
      message: 'ghost is not a scheduled agent',
    });
  });
});
