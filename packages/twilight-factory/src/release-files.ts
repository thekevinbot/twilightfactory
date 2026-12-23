import type { DirSQL } from 'dirsql';
import { database } from './dirsql.js';

// One watch per checkout, never stopped: a stopped dirsql stream kept polling (#1227), and each watch holds a libuv
// pool thread (#1214).
const watched = new Map<DirSQL, Set<() => void>>();

const listeners = (db: DirSQL) => {
  const known = watched.get(db);
  if (known) {
    return known;
  }
  const all = new Set<() => void>();
  watched.set(db, all);
  void (async () => {
    for await (const { table } of db.watch()) {
      if (table === 'releases' || table === 'releases_copied') {
        for (const changed of all) {
          changed();
        }
      }
    }
  })().catch(() => {
    if (watched.get(db) === all) {
      watched.delete(db);
    }
  });
  return all;
};

// `changed` hears each new copy the sync writes, once dirsql holds it.
export const releaseFiles = (cwd: string, changed: () => void) => {
  const all = listeners(database(cwd));
  const listener = () => changed();
  all.add(listener);
  return () => {
    all.delete(listener);
  };
};

// The latest release's tag, null when the repository has none. Undefined until the sync has copied the releases once, so
// no release is offered on a guess.
export const latestReleaseTag = async (cwd: string): Promise<string | null | undefined> => {
  const db = database(cwd);
  await db.ready;
  const [copied] = await db.query('SELECT 1 FROM releases_copied');
  if (copied === undefined) {
    return;
  }
  const [latest] = await db.query('SELECT tag FROM releases WHERE draft = 0 AND prerelease = 0 ORDER BY created_at DESC, id DESC LIMIT 1');
  return typeof latest?.tag === 'string' ? latest.tag : null;
};

// What `sha` has gained since `tag`. Undefined until the sync has compared these two.
export const sinceRelease = async (cwd: string, tag: string, sha: string): Promise<{ commits: number; files: string[] } | undefined> => {
  const db = database(cwd);
  await db.ready;
  const [row] = await db.query('SELECT commits, files FROM release_since WHERE tag = ? AND sha = ?', [tag, sha]);
  return row && { commits: Number(row.commits), files: JSON.parse(String(row.files)) };
};

// The release check reruns on each new copy of GitHub's releases (#3397), which the sync writes.
export const releaseCopy = (cwd: string, changed: () => void) => {
  let stopCopy: (() => void) | undefined;
  return {
    start: () => {
      stopCopy ??= releaseFiles(cwd, changed);
    },
    stop: () => {
      stopCopy?.();
      stopCopy = undefined;
    },
  };
};
