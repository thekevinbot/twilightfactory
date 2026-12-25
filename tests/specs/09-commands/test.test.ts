/**
 * `tf test` runs named specs on GitHub Actions instead of on this box, which has run out of memory before (#1650). The
 * loop pushes the checkout's head to a throwaway `tf-test/` ref, starts `pr-tests.yml` there, hears of the run's end from
 * the sync's copy of GitHub, and deletes the ref.
 */
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { runTf } from '../../utils/command.ts';
import { given } from '../../utils/given.ts';
import { mainRun, seedStore } from '../../utils/store.ts';
import { startTrain, trainStore, warmTrain } from '../../utils/train.ts';
import { git, trainCheckout } from '../../utils/train-git.ts';
import { until } from '../../utils/until.ts';

const repo = 'acme/widgets';
warmTrain(repo, { merge: 'main' });

const SPEC = 'tests/widget.test.ts';

let stop: (() => void) | undefined;
afterEach(() => stop?.());

type Checkout = Awaited<ReturnType<typeof trainCheckout>>;
type Loop = Awaited<ReturnType<typeof startTrain>>;

// `tf test` waiting on the run it started. `end` is that run as the sync then copies it.
const testing = async ({ cwd, origin, main }: Checkout, loop: Loop) => {
  const command = runTf(cwd, loop.env, 'test', SPEC, '-t', 'It turns');
  const dispatched = async () =>
    (await loop.github.requests()).find(({ absoluteUrl }) =>
      absoluteUrl.endsWith('/actions/workflows/pr-tests.yml/dispatches'),
    );
  if (!(await until(async () => (await dispatched()) !== undefined))) {
    throw new Error(`tf started no run:\n${loop.output()}${loop.errors()}`);
  }
  const { ref, inputs } = JSON.parse((await dispatched())?.body ?? '');
  const refs = () => git(origin, 'for-each-ref', 'refs/heads/tf-test/');
  const end = (fields: Record<string, unknown>) => {
    const now = new Date().toISOString();
    return seedStore(cwd, {
      'runs/7.json': mainRun(7, main, {
        workflow: 'pr-tests.yml',
        branch: ref,
        createdAt: now,
        startedAt: now,
        updatedAt: now,
        ...fields,
      }),
    });
  };
  return { command, ref, inputs, refs, end, main, github: loop.github };
};

/** `tf test tests/widget.test.ts -t 'It turns'`. */
describe('tf test', () => {
  const running = given(async () => {
    const checkout = await trainCheckout(repo, []);
    const loop = await startTrain(checkout, trainStore(checkout, []));
    ({ stop } = loop);
    return { checkout, loop };
  });

  /**
   * An agent reads each failing test with its message, and a failing exit code. Eighteen waiting at once once spent every
   * GitHub call tf and the agents share, so waiting reads nothing from GitHub (#2932).
   */
  test('runs the named specs at the head on a ref of its own, prints what failed and deletes the ref', async () => {
    const { checkout, loop } = running();
    const { command, ref, inputs, refs, end, main, github } = await testing(
      checkout,
      loop,
    );
    expect(ref).toMatch(/^tf-test\//);
    expect(JSON.parse(inputs.args)).toEqual([SPEC, '-t', 'It turns']);
    expect(refs()).toBe(`${main} commit\trefs/heads/${ref}`);
    await end({
      conclusion: 'failure',
      jobs: [
        {
          id: 70,
          name: 'named specs',
          status: 'completed',
          conclusion: 'failure',
          step: 'Tests',
          failures: [{ test: 'It turns', message: 'expected 1 to be 2' }],
        },
      ],
    });
    const { code, stdout } = await command;
    expect(stdout).toContain(
      `tf test: failure: https://github.com/${repo}/actions/runs/7\n`,
    );
    expect(stdout).toContain('It turns');
    expect(stdout).toContain('expected 1 to be 2');
    expect(code).toBe(1);
    expect(refs()).toBe('');
    expect(
      (await github.requests()).filter(({ method }) => method === 'GET'),
    ).toEqual([]);
  });

  /** A green check is one line and exit 0. */
  test('says a run passed and exits 0', async () => {
    const { checkout, loop } = running();
    const { command, end } = await testing(checkout, loop);
    await end({});
    expect(await command).toMatchObject({
      code: 0,
      stdout: `tf test: passed: https://github.com/${repo}/actions/runs/7\n`,
    });
  });
});

/** A loop that restarts, as it does on each merge to its own code, while `tf test` waits on it. */
describe('A tf test cut off by a restart of the loop', () => {
  const ENDED = 'tf-test/ended';
  const RUNNING = 'tf-test/running';
  let checkout: Awaited<ReturnType<typeof trainCheckout>>;
  beforeEach(async () => {
    checkout = await trainCheckout(repo, []);
    const { cwd, main } = checkout;
    for (const ref of [ENDED, RUNNING]) {
      git(cwd, 'push', '-q', 'origin', `${main}:refs/heads/${ref}`);
    }
  }, 60_000);

  /** 113 such refs were left on this repository's GitHub. One whose run still goes is kept, as the run reads it (#3396). */
  test('has its ref deleted by the next loop once its run has ended', async () => {
    const { origin, main } = checkout;
    const run = (id: number, branch: string, status: string) =>
      mainRun(id, main, { workflow: 'pr-tests.yml', branch, status });
    const refs = () =>
      git(
        origin,
        'for-each-ref',
        '--format=%(refname:short)',
        'refs/heads/tf-test/',
      );
    ({ stop } = await startTrain(checkout, {
      ...trainStore(checkout, []),
      'runs/7.json': run(7, ENDED, 'completed'),
      'runs/8.json': run(8, RUNNING, 'in_progress'),
    }));
    await until(() => !refs().includes(ENDED));
    expect(refs()).toBe(RUNNING);
  });
});
