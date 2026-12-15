/**
 * `tf` with no command opens Claude Code with tf's mod, and the mod starts tf's loop (#545). A stub `claude` on PATH records each
 * start, so the specs see the exact commands tf runs.
 */
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test } from 'vitest';
import { gitRepo } from '../../../utils/repos.ts';
import { cli } from '../../../utils/tf.ts';

// `failPlugin` makes its `plugin` commands fail, as a Claude Code without them would.
const stubClaude = (exitCode = 0, { failPlugin = false } = {}) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'tf-claude-stub-'));
  const record = path.join(dir, 'started');
  const plugin = failPlugin ? 'if [ "$1" = plugin ]; then exit 1; fi\n' : '';
  writeFileSync(path.join(dir, 'claude'), `#!/bin/sh\necho "$(pwd) $*" >> "${record}"\n${plugin}exit ${exitCode}\n`);
  chmodSync(path.join(dir, 'claude'), 0o755);
  return {
    dir,
    started: () =>
      readFileSync(record, 'utf8')
        .trimEnd()
        .split('\n')
        .map(line => line.trimEnd()),
  };
};

const pkg = path.join(cli[1], '../..');

const tf = (bin: string, cwd: string, ...args: string[]) =>
  spawnSync(cli[0], [...cli.slice(1), ...args], { cwd, env: { ...process.env, PATH: `${bin}:${process.env.PATH}` }, encoding: 'utf8', timeout: 15_000 });

/** The old Pi screen stays one command away, and help lists it. */
test('tf --help lists pi, which opens the Pi screen', () => {
  const { stdout } = spawnSync(cli[0], [...cli.slice(1), '--help'], { encoding: 'utf8', timeout: 15_000 });
  expect(stdout).toMatch(/^\s+pi\s/m);
});
