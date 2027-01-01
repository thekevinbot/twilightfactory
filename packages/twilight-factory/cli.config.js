import { readdirSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const DIST = fileURLToPath(new URL('dist', import.meta.url));
const DAY = 24 * 60 * 60 * 1000;

// A tf that is running loads some of its files late, so a build leaves the last one's where they are for a day.
const sweep = {
  name: 'tf-sweep-old-files',
  writeBundle(_options, bundle) {
    const files = readdirSync(DIST, { recursive: true }).filter(name => !(name in bundle));
    for (const name of files) {
      const stat = statSync(path.join(DIST, name));
      if (stat.isFile() && Date.now() - stat.mtimeMs > DAY) {
        rmSync(path.join(DIST, name));
      }
    }
  },
};

// tf's command with the packages it links, in files by what loads together. Loading its 285 modules one by one took a
// third of a loop's start (#3396). Each file's name carries its content, so cli.js changes whenever any of tf does.
export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  publicDir: false,
  logLevel: 'error',
  plugins: [sweep],
  ssr: { noExternal: true, external: ['dirsql', 'vite'] },
  build: {
    ssr: true,
    outDir: DIST,
    emptyOutDir: false,
    target: 'node24',
    rolldownOptions: {
      input: {
        cli: fileURLToPath(new URL('src/cli.ts', import.meta.url)),
        // dirsql's own command runs this one, by the path in its config (store-tables/cli-config.ts).
        'table-rows': fileURLToPath(new URL('src/store-tables/table-rows.ts', import.meta.url)),
      },
      output: { entryFileNames: '[name].js', chunkFileNames: '[name]-[hash].js' },
    },
  },
});
