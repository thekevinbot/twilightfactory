/**
 * How soon tf's loop answers after it starts. The pane, the commands and the agents' hooks all wait on it when Claude
 * Code opens (#3659).
 */
import { beforeAll, describe, expect, test } from 'vitest';
import { medianOf, timed } from '../../utils/budget.ts';
import { runTf } from '../../utils/command.ts';
import { until } from '../../utils/delivery.ts';
import { idleGitHub } from '../../utils/github.ts';
import { runLoop } from '../../utils/loop.ts';
import { checkout } from '../../utils/repo.ts';

const READY_MS = 750;
const repo = 'acme/widgets';

/** `tf run` in a checkout it has never run in, started over and over. */
describe("tf's loop", () => {
  let ready = 0;

  beforeAll(async () => {
    ready = await medianOf(async () => {
      const { cwd, sha } = await checkout(repo);
      const github = await idleGitHub(repo, sha);
      let stop: (() => void) | undefined;
      try {
        return await timed(async () => {
          const loop = await runLoop(cwd, github.env);
          ({ stop } = loop);
          const answers = async () =>
            (await runTf(cwd, loop.env, 'settings', '--json')).code === 0;
          if (!(await until(answers, 8000))) {
            throw new Error(`tf never answered: ${loop.errors()}`);
          }
        });
      } finally {
        stop?.();
        await github.stop();
      }
    });
  }, 60_000);

  /** From starting `tf run` until `tf settings --json` answers from it, at the median of five starts. */
  test(`answers a command within ${READY_MS} ms of starting`, () => {
    expect(ready).toBeLessThanOrEqual(READY_MS);
  });
});
