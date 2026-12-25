/**
 * tf marks main's head as it starts a run there, and that mark stops a second one until GitHub lists the first (#1486).
 * Here the sync has main's head and not yet the head's marks, as in the moments after main moves (#3396).
 */
import { expect, test } from 'vitest';
import { polled, until } from '../../../utils/until.ts';
import { warmLoop } from '../../../utils/warm-loop.ts';

const repo = 'acme/widgets';
const tf = warmLoop(repo, { env: { TF_INPUT_WAIT_MS: '100' } });

const DISPATCH = '/actions/workflows/tests.yml/dispatches';

/** A run started blind could be a second one on the same commit, so tf says why it holds back and looks again. */
test("tf starts no run on main before it has read the head's marks", async () => {
  const { sha, github, seed, output } = tf();
  await seed();
  const why = `main: error: could not read the statuses of ${sha.slice(0, 7)}`;
  expect(await until(() => output().includes(why))).toBe(true);
  expect(await github.writes()).toEqual([]);

  await seed({ [`statuses/${sha}.json`]: { sha, statuses: [] } });
  const writes = await polled(github.writes, seen => seen.length > 0);
  expect(writes[0]).toContain(DISPATCH);
});
