/**
 * When the scheduled machine leaves an agent alone: a finished run rests until the next fire, a failing main holds a fire
 * back, and an inactive agent sits out its fires (packages/state-machines/scheduled/README.md). Each spec runs `tf run` on
 * a repo with agents on origin/main and a seeded store (#2370, #3396).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, test } from 'vitest';
import { mainRun } from '../../../utils/store.ts';
import { startTrain, warmTrain, trainStore } from '../../../utils/train.ts';
import { git, trainCheckout } from '../../../utils/train-git.ts';
import { polled } from '../../../utils/until.ts';

const repo = 'acme/widgets';
// Ticks often, so a flipped agent is seen within a test's second.
warmTrain(repo, { refreshMs: 100 });
const STATE_FILE = '.state/scheduled/agent.json';
// Fires once a year, so a spec knows the fire a new run answers.
const YEARLY = '0 0 1 1 *';
const YEAR = new Date().getUTCFullYear();
const DUE = `${YEAR}-01-01T00:00:00.000Z`;
const LAST_YEAR = `${YEAR - 1}-01-01T00:00:00.000Z`;

const writeAgent = (cwd: string, name: string, config: object) => {
  mkdirSync(path.join(cwd, 'agents', name), { recursive: true });
  writeFileSync(
    path.join(cwd, 'agents', name, 'agent.json'),
    JSON.stringify({ name, label: name, ...config }),
  );
  writeFileSync(
    path.join(cwd, 'agents', name, 'system.md'),
    `The ${name} agent.\n`,
  );
};

// A checkout whose origin/main holds each agent's folder, under trains or, with `trains: false`, without.
const repoWith = async (
  agents: Record<string, object>,
  { trains = true } = {},
) => {
  const checkout = await trainCheckout(repo, []);
  const { cwd } = checkout;
  for (const [name, config] of Object.entries(agents)) {
    writeAgent(cwd, name, config);
  }
  if (!trains) {
    writeFileSync(path.join(cwd, '.twilightfactory.toml'), '');
  }
  git(cwd, 'add', '-A');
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

const FINISHED = { state: 'complete', tries: 1 };

// tf runs on a checkout with `agents`, where qa's last run answered the fire of `ran`. It is up, with the store seeded,
// before each test.
const tfWith = (
  agents: Record<string, object>,
  { ran, failing = false }: { ran?: string; failing?: boolean } = {},
) => {
  let current: { cwd: string; loop: Awaited<ReturnType<typeof startTrain>> };
  beforeEach(async () => {
    const checkout = await repoWith(agents, { trains: !failing });
    const { cwd, main } = checkout;
    if (ran) {
      ranBefore(cwd, 'qa', { ...FINISHED, due: ran });
    }
    const loop = await startTrain(checkout, {
      ...trainStore(checkout, []),
      ...(failing
        ? { 'runs/1.json': mainRun(1, main, { conclusion: 'failure' }) }
        : {}),
    });
    current = { cwd, loop };
  }, 60_000);
  return () => current;
};

/** A yearly cron, so this year's 1 January fire is due. qa's last run answered it; a witness agent shows a tick went by. */
describe('A scheduled agent whose run has finished', () => {
  const tf = tfWith(
    { qa: { cron: YEARLY }, witness: { cron: YEARLY } },
    { ran: DUE },
  );

  /** Once it has filed everything, the run rests until the cron fires again. With nothing reported, tf files nothing (#1120). */
  test('A finished run with nothing left to file waits for the next fire', async () => {
    const { cwd, loop } = tf();
    expect(await polled(() => started(loop, 'witness'), Boolean)).toBe(true);
    expect(stateOf(cwd, 'qa')).toEqual({ ...FINISHED, due: DUE });
    expect(started(loop, 'qa')).toBe(false);
    expect(
      (await loop.github.writes()).filter(write =>
        /\/issues(?:\/\d+\/comments)?$/.test(write),
      ),
    ).toEqual([]);
  });
});

/** Main's last completed tests run failed, and two agents are due. */
describe('Scheduled agents while main is failing', () => {
  const tf = tfWith(
    {
      waiting: { cron: YEARLY },
      running: { cron: YEARLY, runWhileFailing: true },
    },
    { failing: true },
  );

  /**
   * By default a scheduled agent doesn't run while main is failing, and its fire waits until main passes (#1625). An agent
   * can opt in with `runWhileFailing`. Main counts as failing when its last completed tests run failed (#1935).
   */
  test("A fire while main's last tests run failed waits, unless the agent runs while main is failing", async () => {
    const { cwd, loop } = tf();
    expect(await polled(() => started(loop, 'running'), Boolean)).toBe(true);
    expect(stateOf(cwd, 'running')).toMatchObject({ due: DUE });
    expect(existsSync(path.join(worktree(cwd, 'waiting'), STATE_FILE))).toBe(
      false,
    );
  });
});

/** Two inactive agents are due: qa, which ran last year, and one that never ran. */
describe('An inactive scheduled agent', () => {
  const tf = tfWith(
    {
      qa: { cron: YEARLY, active: false },
      never: { cron: YEARLY, active: false },
      witness: { cron: YEARLY },
    },
    { ran: LAST_YEAR },
  );

  /**
   * Kevin turns scheduled agents on one at a time to watch each (#2347). An agent with `"active": false` in its agent.json
   * sits out its due fires, whether it ran before or never did; once it is active again, its next due fire starts a run.
   */
  test('An inactive agent whose cron is due does not start, and flipping it to active starts it on the next due fire', async () => {
    const { cwd, loop } = tf();
    expect(await polled(() => started(loop, 'witness'), Boolean)).toBe(true);
    expect(stateOf(cwd, 'qa')).toEqual({ ...FINISHED, due: LAST_YEAR });
    expect(existsSync(worktree(cwd, 'never'))).toBe(false);
    writeAgent(cwd, 'qa', { cron: YEARLY, active: true });
    expect(await polled(() => started(loop, 'qa'), Boolean)).toBe(true);
    expect(stateOf(cwd, 'qa')).toMatchObject({ due: DUE });
  });
});
