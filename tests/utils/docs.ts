import { execFile } from 'node:child_process';
import { readdirSync, symlinkSync } from 'node:fs';
import { mkdtempDisposable } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const docs = fileURLToPath(new URL('../../packages/docs/', import.meta.url));
const vitepress = fileURLToPath(new URL('../../node_modules/.bin/vitepress', import.meta.url));

// VitePress keeps its temp files under the root it builds, so each build gets a root of its own that links the docs
// in, and parallel builds don't delete each other's (#2934). It sits in the docs package so its output can import vue.
export const buildDocs = async (outDir: string, env: Record<string, string> = {}) => {
  await using root = await mkdtempDisposable(path.join(docs, '.build-'));
  for (const entry of readdirSync(docs)) {
    if (entry !== 'node_modules' && !entry.startsWith('.build-')) {
      symlinkSync(path.join(docs, entry), path.join(root.path, entry));
    }
  }
  await promisify(execFile)(vitepress, ['build', root.path, '--outDir', outDir], {
    cwd: docs,
    env: { ...process.env, ...env },
    maxBuffer: 64 * 1024 * 1024,
  });
};
