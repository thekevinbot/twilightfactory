import { mkdtempDisposableSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vitepress';
import { vi } from 'vitest';

const docs = fileURLToPath(new URL('../../packages/docs/', import.meta.url));

// Each build gets its own temp dir, so parallel builds don't delete each other's (#2934). It sits in the docs package so its output can import vue.
export const buildDocs = async (outDir: string, env: Record<string, string> = {}) => {
  using temp = mkdtempDisposableSync(path.join(docs, '.build-'));
  for (const [name, value] of Object.entries(env)) {
    vi.stubEnv(name, value);
  }
  try {
    await build(docs, {
      onAfterConfigResolve: config => {
        config.outDir = outDir;
        config.tempDir = temp.path;
      },
    });
  } finally {
    vi.unstubAllEnvs();
  }
};
