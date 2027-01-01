import { writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const here = import.meta.dirname;
const mod = fileURLToPath(new URL('../../packages/twilight-factory/mod/hooks/register.tsx', import.meta.url));

export const MOCK = path.join(tmpdir(), 'mock-claude/claude.mjs');

// Node compiles a file anew on each start unless the cache is on before the file loads, and writes the cache on exit.
const STARTER = `import { enableCompileCache, flushCompileCache } from 'node:module';
enableCompileCache(import.meta.dirname + '/compiled');
setTimeout(flushCompileCache, 500).unref();
await import('./mock.mjs');
`;

// Vitest's global setup: the mock and tf's mod in one file, made once a run, so a start loads nothing else.
export const setup = async () => {
  await build({
    stdin: {
      contents: `import { register } from ${JSON.stringify(mod)};\nimport { start } from './main.ts';\nawait start(register);`,
      resolveDir: here,
      loader: 'ts',
    },
    outfile: path.join(path.dirname(MOCK), 'mock.mjs'),
    bundle: true,
    minify: true,
    platform: 'node',
    format: 'esm',
    // Some of Ink's own dependencies call `require`.
    banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
    // Yoga, Ink's layout, reads its own code from a data URL with `fetch` if there is one, and loading Node's takes 15 ms.
    // The mock calls it as `globalThis.fetch`.
    define: { 'process.env.NODE_ENV': '"production"', fetch: 'undefined' },
    // Ink's debugger, which it loads only when asked to. It needs a package that isn't installed.
    external: ['*/devtools.js'],
    jsxFactory: 'h',
    jsxFragment: 'Fragment',
    alias: { 'claude-code': path.join(here, 'claude-code.ts') },
    // The mod's tsconfig is for its type check.
    tsconfigRaw: '{}',
    logLevel: 'error',
  });
  await writeFile(MOCK, STARTER);
};
