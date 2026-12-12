import { mkdtempDisposableSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vitepress';

const docs = fileURLToPath(new URL('../../packages/docs/', import.meta.url));

// Each build gets its own temp dir, so parallel builds don't delete each other's (#2934). It sits in the docs package so its output can import vue.
export const buildDocs = async (outDir: string, env: Record<string, string> = {}) => {
  using temp = mkdtempDisposableSync(path.join(docs, '.build-'));
  Object.assign(process.env, env);
  await build(docs, {
    onAfterConfigResolve: config => {
      config.outDir = outDir;
      config.tempDir = temp.path;
    },
  });
};
