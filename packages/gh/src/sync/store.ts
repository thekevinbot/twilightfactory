import { mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

// Folders whose files are GitHub's, never committed.
const IGNORED = new Set(['runs', 'statuses', 'check-runs', 'job-logs']);

// Folders that grow with the whole history, so their files' text isn't kept in memory.
const UNKEPT = new Set(['runs', 'job-logs']);

export interface Store {
  read: <T>(file: string) => Promise<T | undefined>;
  list: (folder: string) => Promise<string[]>;
  write: (file: string, value: unknown) => Promise<boolean>;
  writeText: (file: string, text: string) => Promise<boolean>;
}

const parse = <T>(text: string): T | undefined => {
  try {
    return JSON.parse(text) as T;
  } catch {
    return undefined;
  }
};

// Writes only what changed, so dirsql sees no row events for a poll that found nothing new.
export const store = (dir: string): Store => {
  const written = new Map<string, string>();
  const made = new Set<string>();

  const keep = (file: string, text: string) => {
    if (!UNKEPT.has(file.split('/')[0] ?? '')) {
      written.set(file, text);
    }
  };

  const folder = async (file: string) => {
    const parent = path.dirname(path.join(dir, file));
    if (made.has(parent)) {
      return;
    }
    await mkdir(parent, { recursive: true });
    const top = file.split('/')[0] ?? '';
    if (file.includes('/') && IGNORED.has(top)) {
      await writeFile(path.join(dir, top, '.gitignore'), '*\n');
    }
    made.add(parent);
  };

  const current = async (file: string) => {
    const known = written.get(file);
    if (known !== undefined) {
      return known;
    }
    return readFile(path.join(dir, file), 'utf8').catch(() => undefined);
  };

  // Two families can write one file in the same cycle, such as main.json; each file's writes run in order.
  const queues = new Map<string, Promise<boolean>>();

  const put = async (file: string, text: string) => {
    if ((await current(file)) === text) {
      keep(file, text);
      return false;
    }
    await folder(file);
    const target = path.join(dir, file);
    const temp = `${target}.${process.pid}`;
    await writeFile(temp, text);
    await rename(temp, target);
    keep(file, text);
    return true;
  };

  const writeText = (file: string, text: string) => {
    const next = (queues.get(file) ?? Promise.resolve(false)).catch(() => false).then(() => put(file, text));
    queues.set(file, next);
    const done = () => {
      if (queues.get(file) === next) {
        queues.delete(file);
      }
    };
    void next.then(done, done);
    return next;
  };

  return {
    read: async <T>(file: string) => {
      const text = await current(file);
      return text === undefined ? undefined : parse<T>(text);
    },
    list: async (sub: string) => readdir(path.join(dir, sub)).catch(() => []),
    write: (file, value) => writeText(file, `${JSON.stringify(value, null, 2)}\n`),
    writeText,
  };
};
