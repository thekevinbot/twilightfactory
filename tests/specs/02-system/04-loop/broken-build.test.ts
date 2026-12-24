/**
 * An `after_pull` that failed partway leaves some of tf's packages rebuilt and others not. The loop then crashes on
 * every start, before it could pull or build again, so a loop that crashes runs `after_pull` first (#1176).
 */
import { existsSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, test } from 'vitest';
import { runLoop } from '../../../utils/loop.ts';
import { checkout } from '../../../utils/repo.ts';
import { tfBuild } from '../../../utils/tf-build.ts';
import { whenDone } from '../../../utils/when-done.ts';

const BREAKS = [
  /** tf imports by name what the package doesn't have yet, so its code doesn't load. */
  ['does not load', 'export {};\n'],
  /** The package loads, and the crash comes later, outside anything tf waits for (#1174). */
  [
    'crashes once it runs',
    "export * from './whole.js';\nsetTimeout(() => {\n  throw new Error('half built');\n}, 100);\n",
  ],
] as const;

/** One package of a copy of tf's build is broken, and `after_pull` leaves a file where it runs. */
describe.each(BREAKS)('A tf whose code %s', (_name, broken) => {
  let cwd = '';
  let code: number | null = null;
  let errors = '';
  beforeAll(async () => {
    const build = tfBuild();
    const index = build.file('index.js', 'twilight-gh');
    renameSync(index, build.file('whole.js', 'twilight-gh'));
    writeFileSync(index, broken);
    ({ cwd } = await checkout('acme/widgets'));
    writeFileSync(
      path.join(cwd, '.twilightfactory.toml'),
      'after_pull = "touch rebuilt"\n',
    );
    const loop = await runLoop(cwd, {}, { cli: build.cli });
    whenDone(loop.stop);
    code = await loop.exited;
    errors = loop.errors();
  }, 60_000);

  /** The exit isn't 0, so the mod shows the crash, and the next start finds a whole build. */
  test('It runs after_pull, then ends with an error', () => {
    expect(existsSync(path.join(cwd, 'rebuilt'))).toBe(true);
    expect(errors).toContain('tf: crashed; running after_pull: touch rebuilt');
    expect(code).toBe(1);
  });
});
