import { execFile } from 'node:child_process';
import {
  appendFileSync,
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
import { promisify } from 'node:util';
import { whenDone } from './when-done.ts';

const PACKAGE = fileURLToPath(
  new URL('../../packages/twilight-factory/', import.meta.url),
);

// Puts what is in the folder `from` in the folder `to`: a copy of what `copied` names, a link to all else.
const mirror = (from: string, to: string, copied: string[]) => {
  for (const entry of readdirSync(from)) {
    const [source, target] = [path.join(from, entry), path.join(to, entry)];
    if (copied.includes(entry)) {
      cpSync(source, target, { recursive: true });
    } else {
      symlinkSync(source, target);
    }
  }
};

// The file of the build in `dist` whose code has `text` in it. A build names its files by their content and leaves those
// of the last one, so this looks only at what its CLI loads.
export const fileWith = (dist: string, text: string) => {
  const names = new Set(['cli.js']);
  const files: string[] = [];
  for (const name of names) {
    const code = readFileSync(path.join(dist, name), 'utf8');
    for (const [loaded] of code.matchAll(
      /(?<="\.\/)[^"]+-[\w-]{8}\.js(?=")/gu,
    )) {
      names.add(loaded);
    }
    if (code.includes(text)) {
      files.push(path.join(dist, name));
    }
  }
  const [file] = files;
  if (file === undefined || files.length > 1) {
    throw new Error(`${files.length} files of the build have: ${text}`);
  }
  return file;
};

// A copy of tf's build, so a spec can rebuild or break it without touching the one other specs run.
export const tfBuild = () => {
  const root = mkdtempSync(path.join(tmpdir(), 'tf-build-'));
  whenDone(() => rmSync(root, { recursive: true, force: true }));
  mirror(PACKAGE, root, ['dist', 'mod']);
  const dist = path.join(root, 'dist');
  const cli = path.join(dist, 'cli.js');
  return {
    root,
    // tf's mod, which runs this build.
    mod: path.join(root, 'mod'),
    cli,
    dist,
    // Rebuilds tf's CLI into one that runs `before` first.
    rebuild: (before: string) => {
      const [shebang = '', ...code] = readFileSync(cli, 'utf8').split('\n');
      writeFileSync(cli, [shebang, before, ...code].join('\n'));
    },
  };
};

// A copy of tf built from a copy of its source, so a spec can build it again once the package `linked` has changed.
export const tfFromSource = async (linked: string) => {
  const { root, cli } = tfBuild();
  const sources = ['cli.config.js', 'src'];
  for (const entry of ['node_modules', ...sources]) {
    rmSync(path.join(root, entry));
  }
  for (const entry of sources) {
    cpSync(path.join(PACKAGE, entry), path.join(root, entry), {
      recursive: true,
    });
  }
  const installed = path.join(root, 'node_modules');
  const changing = path.join(installed, linked);
  mkdirSync(installed);
  mirror(path.join(PACKAGE, 'node_modules'), installed, []);
  rmSync(changing);
  mkdirSync(changing);
  mirror(path.join(PACKAGE, 'node_modules', linked), changing, ['dist']);
  const build = () =>
    promisify(execFile)(
      path.join(installed, '.bin/vite'),
      ['build', '--config', 'cli.config.js'],
      { cwd: root },
    );
  await build();
  return {
    cli,
    buildChanged: async () => {
      const index = path.join(changing, 'dist/index.js');
      appendFileSync(index, '\nglobalThis.rebuilt = true;\n');
      await build();
    },
  };
};
