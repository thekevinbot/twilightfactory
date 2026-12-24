import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { whenDone } from './when-done.ts';

const PACKAGE = fileURLToPath(
  new URL('../../packages/twilight-factory/', import.meta.url),
);

// A copy of tf's build and of the packages it links from this repository, so a spec can rebuild or break them without
// touching the ones other specs run.
export const tfBuild = () => {
  const root = mkdtempSync(path.join(tmpdir(), 'tf-build-'));
  whenDone(() => rmSync(root, { recursive: true, force: true }));
  const packages = path.join(root, 'node_modules');
  mkdirSync(packages);
  const copied = new Set(['dist', 'mod']);
  for (const entry of readdirSync(PACKAGE)) {
    const from = path.join(PACKAGE, entry);
    if (copied.has(entry)) {
      cpSync(from, path.join(root, entry), { recursive: true });
    } else if (entry !== 'node_modules') {
      symlinkSync(from, path.join(root, entry));
    }
  }
  const installed = path.join(PACKAGE, 'node_modules');
  const names = readdirSync(installed);
  for (const name of names) {
    const from = path.join(installed, name);
    const to = path.join(packages, name);
    if (name.startsWith('twilight-')) {
      mkdirSync(to);
      for (const entry of ['package.json', 'dist']) {
        cpSync(path.join(from, entry), path.join(to, entry), {
          recursive: true,
        });
      }
      symlinkSync(
        path.join(from, 'node_modules'),
        path.join(to, 'node_modules'),
      );
    } else {
      symlinkSync(from, to);
    }
  }
  return {
    // tf's mod, which runs this build.
    mod: path.join(root, 'mod'),
    cli: path.join(root, 'dist/cli.js'),
    // A file of tf's own build, or of a linked package's.
    file: (name: string, linked?: string) =>
      path.join(linked ? path.join(packages, linked) : root, 'dist', name),
    // Rebuilds tf's CLI into one that runs `before` first.
    rebuild: (before: string) => {
      const cli = path.join(root, 'dist/cli.js');
      const [shebang = '', ...code] = readFileSync(cli, 'utf8').split('\n');
      writeFileSync(cli, [shebang, before, ...code].join('\n'));
    },
  };
};
