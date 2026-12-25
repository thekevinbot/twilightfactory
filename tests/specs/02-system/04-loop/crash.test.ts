/** An error nothing in tf catches ends its loop with an error, whatever the loop was doing, so the mod can show it (#1176). */
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, test } from 'vitest';
import { busyStore } from '../../../utils/busy-store.ts';
import { idleGitHub } from '../../../utils/github.ts';
import { runLoop } from '../../../utils/loop.ts';
import { tfBuild } from '../../../utils/tf-build.ts';
import { trainStore, trainTicks } from '../../../utils/train.ts';
import { trainCheckout } from '../../../utils/train-git.ts';
import { seedStore } from '../../../utils/store.ts';
import { until } from '../../../utils/until.ts';
import { whenDone } from '../../../utils/when-done.ts';

const repo = 'acme/widgets';

/** The sync writes what it reads from GitHub as tf crashes, so tf is reading some of it at that moment. */
describe('A tf that crashes while the store changes', () => {
  let code: number | null = null;
  let errors = '';
  beforeAll(async () => {
    const build = tfBuild();
    build.rebuild(
      `if (process.argv[2] === 'run') {
        const { existsSync, rmSync } = await import('node:fs');
        setInterval(() => {
          if (existsSync('crash')) { rmSync('crash'); throw new Error('something broke'); }
        }, 10);
      }`,
    );
    const checkout = await trainCheckout(repo, []);
    const github = await idleGitHub(repo, checkout.main);
    seedStore(checkout.cwd, trainStore(checkout, []));
    const loop = await runLoop(checkout.cwd, github.env, { cli: build.cli });
    whenDone(async () => {
      loop.stop();
      await github.stop();
    });
    await trainTicks(loop.output, 1, 30_000);
    const rest = busyStore(checkout.cwd);
    writeFileSync(path.join(checkout.cwd, 'crash'), '');
    await until(() => loop.errors().includes('something broke'), 10_000);
    rest();
    const late = setTimeout(loop.stop, 10_000);
    code = await loop.exited;
    clearTimeout(late);
    errors = loop.errors();
  }, 60_000);

  /** It printed the error and then hung for good, so the mod never showed a crash nor started tf again (#3396). */
  test('ends with an error', () => {
    expect(errors).toContain('something broke');
    expect(code).toBe(1);
  });
});
