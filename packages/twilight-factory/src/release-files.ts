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

// The latest release's tag, null when the repository has none. Throws until the loop has copied the releases once, as
// a failed read of GitHub did, so no release is offered on a guess.
export const latestReleaseTag = async (cwd: string): Promise<string | null> => {
  const db = database(cwd);
  await db.ready;
  const [copied] = await db.query('SELECT 1 FROM releases_copied');
  if (copied === undefined) {
    throw new Error("tf has not copied GitHub's releases yet");
  }
  const [latest] = await db.query('SELECT tag FROM releases WHERE draft = 0 AND prerelease = 0 ORDER BY created_at DESC, id DESC LIMIT 1');
  return typeof latest?.tag === 'string' ? latest.tag : null;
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
