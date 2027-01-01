import { writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { type BuildOptions, build } from 'esbuild';

const here = import.meta.dirname;
const mod = fileURLToPath(new URL('../../packages/twilight-factory/mod', import.meta.url));

export const MOCK = path.join(tmpdir(), 'mock-claude/claude.mjs');

// Node compiles a file anew on each start unless the cache is on before the file loads, and writes the cache on exit.
const STARTER = `import { enableCompileCache, flushCompileCache } from 'node:module';
enableCompileCache(import.meta.dirname + '/compiled');
setTimeout(flushCompileCache, 500).unref();
await import('./mock.mjs');
`;

const OPTIONS = {
  bundle: true,
  minify: true,
  platform: 'node',
  format: 'esm',
  jsxFactory: 'h',
  jsxFragment: 'Fragment',
  alias: { 'claude-code': path.join(here, 'claude-code.ts') },
  // The mod's tsconfig is for its type check.
  tsconfigRaw: '{}',
  logLevel: 'error',
} satisfies BuildOptions;

const registerIn = (root: string) => JSON.stringify(path.join(root, 'hooks/register.tsx'));

// The `register` of the mod in `root` as its files are now, for a mock whose mod changed under it.
export const registerNow = async (root: string) => {
  const outfile = path.join(path.dirname(MOCK), `mod-${process.pid}-${Date.now()}.mjs`);
  await build({ ...OPTIONS, entryPoints: [path.join(root, 'hooks/register.tsx')], outfile });
  const { register } = await import(outfile);
  return register;
};

// Vitest's global setup: the mock and tf's mod in one file, made once a run, so a start loads nothing else.
export const setup = async () => {
  const self = import.meta.filename;
  await build({
    ...OPTIONS,
    stdin: {
      contents: `
        import { register } from ${registerIn(mod)};
        import { start } from './main.ts';
        await start(register, async root => (await import(${JSON.stringify(self)})).registerNow(root));
      `,
      resolveDir: here,
      loader: 'ts',
    },
    outfile: path.join(path.dirname(MOCK), 'mock.mjs'),
    // Some of Ink's own dependencies call `require`.
    banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
    // Yoga, Ink's layout, reads its own code from a data URL with `fetch` if there is one, and loading Node's takes 15 ms.
    // The mock calls it as `globalThis.fetch`.
    define: { 'process.env.NODE_ENV': '"production"', fetch: 'undefined' },
    // This file, and Ink's debugger, which it loads only when asked to and which needs a package that isn't installed.
    external: [self, '*/devtools.js'],
  });
  await writeFile(MOCK, STARTER);
};
