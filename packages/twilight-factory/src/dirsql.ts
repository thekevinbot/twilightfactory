import { mkdirSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { DirSQL, type RowEvent } from 'dirsql';
import { SETTINGS } from './store-tables/settings.js';
import { AGENTS } from './store-tables/agents.js';
import { TRAINS } from './store-tables/trains.js';
import { PULL_REQUESTS } from './store-tables/pull-requests.js';
import { RUNS } from './store-tables/runs.js';
import { ISSUES } from './store-tables/issues.js';
import { STATUSES } from './store-tables/statuses.js';

// Per-checkout settings, kept apart from actions (#959). The folder is gitignored, so they have no history.
export const SETTINGS_DIR = '.twilightfactory';

// Where the tables' globs start.
const ANCHORS = [
  '.worktrees',
  'agents',
  '.tf/review',
  path.join(SETTINGS_DIR, 'trains'),
  path.join(SETTINGS_DIR, 'issues'),
  path.join(SETTINGS_DIR, 'pull-requests'),
  path.join(SETTINGS_DIR, 'runs'),
  path.join(SETTINGS_DIR, 'statuses'),
  path.join(SETTINGS_DIR, 'check-runs'),
  path.join(SETTINGS_DIR, 'releases'),
];

// tf's data as SQL, each table parsing its files in-process (#1214). A file caught mid-write gives no row, and the end of
// the write is another event.
const TABLES = [...SETTINGS, ...AGENTS, ...TRAINS, ...PULL_REQUESTS, ...RUNS, ...ISSUES, ...STATUSES];

const IGNORE = ['.worktrees', 'agents', '.tf/review'].flatMap(dir => [`${dir}/*/[!.]*/**`, `${dir}/*/.[!s]*/**`]);

const open = new Map<string, DirSQL>();

// One instance per checkout for the life of the process: each runs a thread, and each watch on one held a libuv
// pool thread, which starved every file read in the loop (#1209, #1214).
export const database = (root: string) => {
  // tf names a checkout both by its cwd and by git's toplevel.
  const key = realpathSync(root);
  const known = open.get(key);
  if (known) {
    return known;
  }
  // The watcher fails on a glob whose folder is missing; git shows no empty folder.
  for (const dir of ANCHORS) {
    mkdirSync(path.join(key, dir), { recursive: true });
  }
  // `.worktrees/` and `.twilightfactory/` are often gitignored.
  // Only `.state/` in each worktree; the rest of a checkout is thousands of files no table reads.
  const db = new DirSQL({ root: key, tables: TABLES, ignore: IGNORE, noIgnore: true });
  open.set(key, db);
  db.ready.catch(() => {
    if (open.get(key) === db) {
      open.delete(key);
    }
    db.close();
  });
  return db;
};

type Heard = (event: RowEvent) => void;

// Every listener shares the instance's one watch, never stopped: each watch holds one of libuv's four pool threads, so a
// few starve every file read in the loop (#1214, #3390), and a stopped stream kept polling (#1227).
const heard = new Map<DirSQL, Set<Heard>>();

export const onRowChange = (db: DirSQL, listener: Heard) => {
  let listeners = heard.get(db);
  if (!listeners) {
    const all = new Set<Heard>();
    heard.set(db, all);
    listeners = all;
    void (async () => {
      for await (const event of db.watch()) {
        for (const each of all) {
          each(event);
        }
      }
    })().catch(() => {
      if (heard.get(db) === all) {
        heard.delete(db);
      }
    });
  }
  const mine = listeners;
  mine.add(listener);
  return () => {
    mine.delete(listener);
  };
};

// A paused loop drops its copy of the checkout's files; the next read opens a fresh one on what is there then (#3669).
export const closeDatabase = (root: string) => {
  const key = realpathSync(root);
  const db = open.get(key);
  if (!db) {
    return;
  }
  open.delete(key);
  heard.delete(db);
  db.close();
};
