import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempDisposableSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const docs = fileURLToPath(new URL('../../packages/docs/', import.meta.url));

// VitePress deletes <root>/.vitepress/.temp after each build, so parallel builds each need their own root (#2934).
export const buildDocs = (outDir: string, env: Record<string, string> = {}): void => {
  using root = mkdtempDisposableSync(path.join(docs, '.build-'));
  const config = path.join(root.path, '.vitepress', 'config.ts');
  mkdirSync(path.dirname(config));
  writeFileSync(config, `import config from '../../.vitepress/config.ts';\nexport default { ...config, srcDir: ${JSON.stringify(docs)} };\n`);
  execFileSync('node_modules/.bin/vitepress', ['build', root.path, '--outDir', outDir], { cwd: docs, stdio: 'pipe', env: { ...process.env, ...env } });
};
