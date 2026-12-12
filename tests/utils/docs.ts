import { execFile } from 'node:child_process';
import { mkdtempDisposableSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const docs = fileURLToPath(new URL('../../packages/docs/', import.meta.url));

// The docs config reads its source trees from env when it loads, so each build runs in a child that gets its own env.
const BUILD = `
const { build } = await import('vitepress');
const [root, outDir, tempDir] = process.argv.slice(1);
await build(root, { onAfterConfigResolve: config => { config.outDir = outDir; config.tempDir = tempDir; } });
`;

// Each build gets its own temp dir, so parallel builds don't delete each other's (#2934). It sits in the docs package so its output can import vue.
export const buildDocs = async (outDir: string, env: Record<string, string> = {}) => {
  using temp = mkdtempDisposableSync(path.join(docs, '.build-'));
  await promisify(execFile)(process.execPath, ['--input-type=module', '-e', BUILD, docs, outDir, temp.path], {
    cwd: docs,
    env: { ...process.env, ...env },
    maxBuffer: 64 * 1024 * 1024,
  });
};
