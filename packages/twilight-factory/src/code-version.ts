import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const { dependencies } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
  dependencies: Record<string, string>;
};

// tf's own build and the packages it links from the repo: what `after_pull` rebuilds (#464).
const codeDirs = (): string[] =>
  [
    import.meta.url,
    ...Object.keys(dependencies)
      .filter(name => name.startsWith('twilight-'))
      .map(name => import.meta.resolve(name)),
  ].map(url => path.dirname(fileURLToPath(url)));

interface CodeFile {
  file: string;
  size: number;
  changed: number;
}

// Undefined while a build has emptied or removed one of the dirs.
const builtFiles = (dirs: string[]): CodeFile[] | undefined => {
  try {
    const files = dirs.map(dir =>
      readdirSync(dir, { recursive: true, encoding: 'utf8' })
        .filter(name => name.endsWith('.js'))
        .sort()
        .map(name => {
          const file = path.join(dir, name);
          const { size, ctimeMs } = statSync(file);
          return { file, size, changed: ctimeMs };
        }),
    );
    return files.every(({ length }) => length > 0) ? files.flat() : undefined;
  } catch {
    return undefined;
  }
};

const hashOf = (files: CodeFile[]): string | undefined => {
  const hash = createHash('sha256');
  try {
    for (const { file } of files) {
      hash.update(file);
      hash.update(readFileSync(file));
    }
  } catch {
    return undefined;
  }
  return hash.digest('hex');
};

const SECOND = 1000;
// Checks in a row that must read the same new build: a rebuild writes for a while, so a build counts once it holds still.
const STILL = 3;

// Any rebuild, not only after_pull's: a local build to preview a change reloads too (#501).
export const watchCode = (onChange: () => void, every = SECOND) => {
  const dirs = codeDirs();
  let stamp: string | undefined;
  let version: string | undefined;
  // Reading every file each second took a twentieth of an idle process's time, so only a changed build is read.
  const check = () => {
    const files = builtFiles(dirs);
    const next = files && JSON.stringify(files);
    if (next === undefined || next !== stamp) {
      version = files && hashOf(files);
      // A file written since it was listed is read new and dated old, so this build has no version yet (#3396).
      if (JSON.stringify(builtFiles(dirs)) !== next) {
        version = undefined;
      }
      stamp = version && next;
    }
    return { files, version };
  };
  const start = check();
  // tf may have loaded a file written since it started from before the write or after it, so it counts as other code.
  const loaded = start.files?.some(({ changed }) => changed > performance.timeOrigin) ? undefined : start.version;
  let last: string | undefined;
  let still = 0;
  const timer = setInterval(() => {
    const { version: now } = check();
    still = now !== undefined && now === last ? still + 1 : 1;
    last = now;
    if (now === undefined || now === loaded || still < STILL) {
      return;
    }
    onChange();
  }, every);
  timer.unref();
  return () => clearInterval(timer);
};
