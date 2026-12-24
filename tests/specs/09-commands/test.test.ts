/**
 * `tf test` runs named specs on GitHub Actions instead of on this box, which has run out of memory before (#1650). The
 * loop pushes the checkout's head to a throwaway `tf-test/` ref, starts `pr-tests.yml` there, hears of the run's end from
 * the sync's copy of GitHub, and deletes the ref.
 */
import { afterEach, describe, expect, test } from 'vitest';
import { runTf } from '../../utils/command.ts';
import { until } from '../../utils/delivery.ts';
import { mainRun, seedStore } from '../../utils/store.ts';
import { startTrain, trainStore, warmTrain } from '../../utils/train.ts';
import { git, trainCheckout } from '../../utils/train-git.ts';

const repo = 'acme/widgets';
warmTrain(repo, { merge: 'main' });

const SPEC = 'tests/widget.test.ts';

let stop: (() => void) | undefined;
afterEach(() => stop?.());

// `tf test` waiting on the run it started. `end` is that run as the sync then copies it.
const testing = async () => {
  const checkout = await trainCheckout(repo, []);
  const loop = await startTrain(checkout, trainStore(checkout, []));
  ({ stop } = loop);
  const { cwd, origin, main } = checkout;
  const command = runTf(cwd, loop.env, 'test', SPEC, '-t', 'It turns');
  const dispatched = async () =>
    (await loop.github.requests()).find(({ absoluteUrl }) =>
      absoluteUrl.endsWith('/actions/workflows/pr-tests.yml/dispatches'),
    );
  if (!(await until(async () => (await dispatched()) !== undefined, 700))) {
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
  /**
   * An agent reads each failing test with its message, and a failing exit code. Eighteen waiting at once once spent every
   * GitHub call tf and the agents share, so waiting reads nothing from GitHub (#2932).
   */
  test('runs the named specs at the head on a ref of its own, prints what failed and deletes the ref', async () => {
    const { command, ref, inputs, refs, end, main, github } = await testing();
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
    const { command, end } = await testing();
    await end({});
    expect(await command).toMatchObject({
      code: 0,
      stdout: `tf test: passed: https://github.com/${repo}/actions/runs/7\n`,
    });
  });
});
