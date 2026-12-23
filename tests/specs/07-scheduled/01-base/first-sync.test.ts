/**
 * A scheduled agent's run depends on GitHub: a failing main holds it back, and it can ask for main's newest runs. So in a
 * checkout tf has never read GitHub for, a due agent waits for the first read to end, then starts at once and not a
 * refresh, up to a minute, later (#3396).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, test } from 'vitest';
import { until } from '../../../utils/delivery.ts';
import { idleGitHub } from '../../../utils/github.ts';
import { runLoop } from '../../../utils/loop.ts';
import { mainRun, seedStore } from '../../../utils/store.ts';
import { trainStore } from '../../../utils/train.ts';
import { git, trainCheckout } from '../../../utils/train-git.ts';
import { whenDone } from '../../../utils/when-done.ts';

const repo = 'acme/widgets';

// tf in a checkout with a due agent, `qa`, and no copy of GitHub, once it has looked at its scheduled agents.
const waiting = async (merge: 'main' | 'train') => {
  const checkout = await trainCheckout(repo, []);
  const { cwd } = checkout;
  writeFileSync(
    path.join(cwd, '.twilightfactory.toml'),
    `merge = "${merge}"\n`,
  );
  const folder = path.join(cwd, 'agents', 'qa');
  mkdirSync(folder, { recursive: true });
  writeFileSync(
    path.join(folder, 'agent.json'),
    JSON.stringify({ name: 'qa', label: 'qa', cron: '0 0 1 1 *' }),
  );
  writeFileSync(path.join(folder, 'system.md'), 'The qa agent.\n');
  git(cwd, 'add', '-A');
  git(cwd, 'commit', '-q', '-m', 'agents');
  git(cwd, 'push', '-q', 'origin', 'HEAD:main');
  git(cwd, 'fetch', '-q', 'origin');
  const main = git(cwd, 'rev-parse', 'HEAD');
  const github = await idleGitHub(repo, main);
  const loop = await runLoop(cwd, github.env);
  whenDone(async () => {
    loop.stop();
    await github.stop();
  });
  await until(() => /^tick: scheduled 1$/m.test(loop.output()), 30_000);
  // Its second look, if it takes one before the read ends, comes well within this.
  await until(() => /^tick: scheduled 2$/m.test(loop.output()), 2000);
  return { checkout: { ...checkout, main }, loop };
};

/** Under trains, which don't wait on main's own tests, an agent can still ask for runs only the read brings. */
describe('Under trains', () => {
  let tf: Awaited<ReturnType<typeof waiting>>;
  beforeEach(async () => {
    tf = await waiting('train');
  }, 60_000);

  /** tf has looked at its scheduled agents and started none; once its first read ends, `qa` starts. */
  test('It starts a due agent once the first read of GitHub ends, and not before', async () => {
    const { checkout, loop } = tf;
    expect(loop.starts()).toEqual([]);
    await seedStore(checkout.cwd, trainStore(checkout, []));
    await until(() => loop.starts().length > 0, 800);
    expect(loop.starts()).toMatchObject([{ kind: 'agent', name: 'qa' }]);
  });
});

/** Without trains, a failing main holds a due agent back, which tf only knows from the read. */
describe('Without trains', () => {
  let tf: Awaited<ReturnType<typeof waiting>>;
  beforeEach(async () => {
    tf = await waiting('main');
  }, 60_000);

  /** The first read lists a failed tests run on main, so `qa` still waits; #12, claimed, shows tf acted on that read. */
  test("It starts no due agent when the first read of GitHub shows main's tests failed", async () => {
    const { checkout, loop } = tf;
    await seedStore(checkout.cwd, {
      ...trainStore(checkout, []),
      'runs/1.json': mainRun(1, checkout.main, { conclusion: 'failure' }),
      'issues/12.json': {
        number: 12,
        title: 'Make the widget blue',
        body: '',
        state: 'open',
        labels: ['claim'],
        author: 'thekevinscott',
        url: `https://github.com/${repo}/issues/12`,
        createdAt: '2026-12-14T00:00:00Z',
      },
    });
    await until(() => loop.starts().length > 0, 800);
    expect(loop.starts()).toMatchObject([{ kind: 'issue', number: 12 }]);
  });
});
