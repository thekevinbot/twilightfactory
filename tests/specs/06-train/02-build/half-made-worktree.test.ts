/**
 * tf builds the two halves of a failed train side by side, each in a worktree of its own. While git makes a worktree,
 * any other git command that lists the repository's worktrees fails on the half-made one (#3396).
 */
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test } from 'vitest';
import {
  feeder,
  LOOKED,
  startTrain,
  trainRun,
  trainStore,
  warmTrain,
} from '../../../utils/train.ts';
import { pushTrain, trainCheckout } from '../../../utils/train-git.ts';
import { settledAfter } from '../../../utils/until.ts';

const repo = 'acme/widgets';

// A git whose first worktree stays half made for a tenth of a second: its folder is there and its files still empty.
const slowFirstWorktree = () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'tf-slow-git-'));
  const file = path.join(dir, 'git');
  const PATH = process.env.PATH ?? '';
  writeFileSync(
    file,
    `#!/bin/sh
PATH='${PATH}'
if [ "$1 $2" = 'worktree add' ] && mkdir .git/slowed 2>/dev/null; then
  half=.git/worktrees/half-made
  mkdir -p "$half"
  echo /tmp/half-made/.git > "$half/gitdir"
  : > "$half/HEAD"
  : > "$half/commondir"
  sleep 0.1
  rm -r "$half"
fi
exec git "$@"
`,
  );
  chmodSync(file, 0o755);
  return `${dir}:${PATH}`;
};

warmTrain(repo, { env: { PATH: slowFirstWorktree() } });

/** One half failed, the pane showed git's error, and that half's tests started only after tf's next look (#3396). */
test('Both halves of failed train #40 start, with no error shown, though git is slow to make the first worktree', async () => {
  const checkout = await trainCheckout(repo, [18, 21]);
  const sha = pushTrain(checkout.cwd, checkout.main, checkout.heads);
  const { output } = await startTrain(checkout, {
    ...trainStore(checkout, [
      feeder(checkout, 18),
      feeder(checkout, 21),
      { number: 40, head: 'train', sha },
    ]),
    'runs/9.json': trainRun(repo, 9, 'train', sha, { conclusion: 'failure' }),
  });
  await settledAfter(output, LOOKED);
  expect(output()).not.toContain('tf: train:');
  expect([
    checkout.branch('split-40-a') !== '',
    checkout.branch('split-40-b') !== '',
  ]).toEqual([true, true]);
});
