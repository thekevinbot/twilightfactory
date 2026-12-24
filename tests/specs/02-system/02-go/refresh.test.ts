/**
 * `refresh_ms` in `.twilightfactory.toml` sets how often tf looks at main again with nothing new to tell it to (#1904),
 * and `TF_REFRESH_MS` overrides it.
 */
import { describe, expect, test } from 'vitest';
import { WAIT_MS } from '../../../utils/delivery.ts';
import { warmLoop } from '../../../utils/warm-loop.ts';
import { until } from '../../../utils/until.ts';

const repo = 'acme/widgets';

/** tf is asked for a look every 100 ms, where the default is a minute, and GitHub refuses each test run tf starts. */
describe.each([
  { name: 'refresh_ms = 100', config: 'refresh_ms = 100\n', env: undefined },
  {
    name: 'TF_REFRESH_MS=100 over refresh_ms = 60000',
    config: 'refresh_ms = 60000\n',
    env: { TF_REFRESH_MS: '100' },
  },
])('$name', ({ config, env }) => {
  const tf = warmLoop(repo, { config, env, refuseDispatch: true });

  /** A refused run changes nothing tf hears of, so each new try is another look at main. */
  test('tf tries the refused run again within the second', async () => {
    const { github, sha, seed } = tf();
    await seed({ [`statuses/${sha}.json`]: { sha, statuses: [] } });
    const tries = async () =>
      (await github.writes()).filter(write => write.endsWith('/dispatches'))
        .length;
    expect(await until(async () => (await tries()) >= 3, WAIT_MS)).toBe(true);
  });
});
