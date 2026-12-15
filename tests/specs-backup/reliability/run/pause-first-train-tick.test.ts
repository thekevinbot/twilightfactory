/**
 * `tf pause` waits for the machines' runs in flight. The first train tick waits for tf's first read of the repository's
 * rulesets, and a pause that stopped that read left the tick waiting on it until its five-minute bound, so specs that
 * share one loop failed to pause it under load (#3669).
 */
import { execFile } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { expect, test } from 'vitest';
import { cli } from '../../../utils/tf.ts';
import { github, pathOf, RULESET_IN_PLACE, repo, repos, runLoop } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';

const RULESET_READ_MS = 5000;

/**
 * GitHub answers the ruleset's own read slowly, so the first train tick is still waiting on it when `tf pause` comes.
 * The pause must end once that read does, not at the tick's five-minute bound.
 */
test('tf pause during the first train tick ends once its rulesets read does', async () => {
  const { checkout } = await repos([]);
  const fixture = github([]);
  writeFileSync(path.join(fixture.dir, 'api.github.com', 'repos', repo, `rulesets/${RULESET_IN_PLACE.id}.delay.json`), String(RULESET_READ_MS));
  const loop = await runLoop(checkout, fixture.dir);
  await expect.poll(() => loop.sent().some(sent => sent.method === 'GET' && pathOf(sent) === '/rulesets'), { timeout: 30_000 }).toBe(true);

  const paused = await promisify(execFile)(cli[0], [...cli.slice(1), 'pause'], { cwd: checkout, env: loop.env, timeout: RULESET_READ_MS + 15_000 }).then(
    () => 'paused',
    (error: { killed?: boolean }) => (error.killed ? 'still waiting' : 'failed'),
  );
  expect(paused).toBe('paused');
}, 90_000);
