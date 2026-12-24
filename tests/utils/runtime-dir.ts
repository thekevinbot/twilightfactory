import { mkdtempSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { whenDone } from './when-done.ts';

const dirs: { dir: string; free: boolean }[] = [];

// The folder a loop's socket is in. This worker lends it again once the test or file that asked is done, so a review
// server, which finds the loop by this folder, can serve the next test's loop too (web-pane.ts).
export const runtimeDir = () => {
  let lent = dirs.find(({ free }) => free);
  if (!lent) {
    lent = {
      dir: mkdtempSync(path.join(tmpdir(), 'tf-runtime-')),
      free: false,
    };
    dirs.push(lent);
  }
  lent.free = false;
  const { dir } = lent;
  whenDone(async () => {
    await rm(path.join(dir, 'twilightfactory'), {
      recursive: true,
      force: true,
    });
    lent.free = true;
  });
  return dir;
};

export const isLent = (runtime = '') => dirs.some(({ dir }) => dir === runtime);
