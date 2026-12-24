import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  symlinkSync,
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
  const own = new Set(['dist', 'node_modules']);
  for (const entry of readdirSync(PACKAGE)) {
    if (!own.has(entry)) {
      symlinkSync(path.join(PACKAGE, entry), path.join(root, entry));
    }
  }
  cpSync(path.join(PACKAGE, 'dist'), path.join(root, 'dist'), {
    recursive: true,
  });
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
    cli: path.join(root, 'dist/cli.js'),
    // A file of tf's own build, or of a linked package's.
    file: (name: string, linked?: string) =>
      path.join(linked ? path.join(packages, linked) : root, 'dist', name),
  };
};
