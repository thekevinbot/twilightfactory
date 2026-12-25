/**
 * A key with a value of the wrong type in `.twilightfactory.toml` (#401). tf doesn't guess what was meant: it says what
 * is wrong and holds back until the file is fixed, while a key it doesn't know only gets a warning.
 */
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { runTf } from '../../../utils/command.ts';
import { autoMerged } from '../../../utils/delivery.ts';
import { given } from '../../../utils/given.ts';
import { storedIssue } from '../../../utils/store.ts';
import { openPull } from '../../../utils/train.ts';
import { until } from '../../../utils/until.ts';
import { sharedLoop, warmLoop } from '../../../utils/warm-loop.ts';

const repo = 'acme/widgets';
const CONFIG = '.twilightfactory.toml';
// tf looks too often here to ever fall quiet, so a few looks at a full store stand for all it will do.
const LOOKS = /(?:^tick: main \d+\n[\s\S]*?){3}/m;

/**
 * `merge` is neither of the two values tf knows, while main has no test run, a pull request is open and an issue is
 * claimed.
 */
describe('A loop whose config has a wrong value', () => {
  const tf = warmLoop(repo, {
    config: 'merge = "trains"\n',
    env: { TF_REFRESH_MS: '50' },
  });
  // Held back, tf ticks before it has opened its store. It gives its state only after.
  const held = given(async () => {
    const { cwd, env, github, log, output, seed, sha, starts } = tf();
    await seed({
      [`statuses/${sha}.json`]: { sha, statuses: [] },
      'issues/12.json': storedIssue(repo, 12, { labels: ['claim'] }),
      'pull-requests/34.json': openPull(repo, 34, 'issue-34', 'h34'),
    });
    await runTf(cwd, env, 'state', '--json');
    const read = output().length;
    await until(() => LOOKS.test(output().slice(read)));
    return {
      log,
      starts,
      tested: async () =>
        (await github.writes()).some(write => write.endsWith('/dispatches')),
      merging: async () => autoMerged(await github.requests()),
      fix: () => writeFile(path.join(cwd, CONFIG), 'merge = "main"\n'),
    };
  });

  /** A run on main is part of how pull requests land, which the config decides (#1798). */
  test('says so, and starts no test run on main until it is fixed', async () => {
    const { fix, log, tested } = held();
    expect(log()).toContain(
      `main: error: ${CONFIG}: merge: expected "main" or "train"\n`,
    );
    expect(await tested()).toBe(false);
    await fix();
    expect(await until(tested)).toBe(true);
  });

  /**
   * tf used to fall back to merging pull requests one by one, which would put untested ones on main in a repository
   * that lands them by train (#1798, #3396).
   */
  test('turns on no auto-merge and starts no agent until it is fixed', async () => {
    const { fix, merging, starts } = held();
    expect([await merging(), starts()]).toEqual([false, []]);
    await fix();
    expect(await until(async () => starts().length > 0 && merging())).toBe(
      true,
    );
  });
});

/** Every key with a value it can't have, in the state tf gives the pane and any agent that asks. */
describe('The state tf reports', () => {
  const tf = sharedLoop(repo, ({ seed }) => seed());

  /** Without the key and what it takes, Kevin would be left to guess which line holds tf back. */
  test.each([
    ['refresh_ms = "often"', 'refresh_ms: expected a positive integer'],
    ['refresh_ms = 0', 'refresh_ms: expected a positive integer'],
    ['after_pull = ["just build"]', 'after_pull: expected a string'],
    ['worktree_setup = true', 'worktree_setup: expected a string'],
    ['merge = "trains"', 'merge: expected "main" or "train"'],
    [
      'review = "localhost"',
      'review: expected a table with an optional server table',
    ],
    [
      '[review]\nserver = 4000',
      'review: expected a table with an optional server table',
    ],
  ])('says what is wrong with %j', async (config, wrong) => {
    const { cwd, env } = tf();
    await writeFile(path.join(cwd, CONFIG), `${config}\n`);
    const { stdout } = await runTf(cwd, env, 'state', '--json');
    expect(JSON.parse(stdout)).toMatchObject({
      warnings: [{ kind: 'config', text: `${CONFIG}: ${wrong}` }],
    });
  });
});
