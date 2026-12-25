/**
 * A GitHub App config whose key file is missing (#101). Falling back to the user's token in silence would start runs as
 * the wrong actor.
 */
import { expect, test } from 'vitest';
import { warmLoop } from '../../../utils/warm-loop.ts';
import { settledAfter } from '../../../utils/until.ts';

const tf = warmLoop('acme/widgets', { app: 'keyless' });

/** Main's head has no run, so tf would start one. It says what is wrong with the app instead (#101). */
test('tf says the app has no key, and starts no run', async () => {
  const { sha, github, log, seed } = tf();
  await seed({ [`statuses/${sha}.json`]: { sha, statuses: [] } });
  const said =
    /^main: error: can't read the GitHub App key at .*github-app\.pem$/m;
  expect(await settledAfter(log, said)).toBe(true);
  expect(await github.writes()).toEqual([]);
});
