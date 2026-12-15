import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { gitToplevel } from './github-repo.js';

export const CONFIG_FILE = '.twilightfactory.toml';
// Gitignored, for values of one machine, e.g. the review server's host (#1401).
export const LOCAL_CONFIG_FILE = '.twilightfactory.local.toml';

export interface Config {
  poll_ms?: number;
  refresh_ms?: number;
  // How often tf polls each GitHub input of its machines; a change reruns only the machines that read it (#448).
  watch_ms?: number;
  // A shell command run at the repo root each time tf fast-forwards main, e.g. to rebuild tf itself.
  after_pull?: string;
  // "train" lands pull requests through the train branch and its one pull request; "main", the default, one by one (#1798).
  merge?: 'main' | 'train';
  // A shell command run in each agent worktree tf creates, before the agent starts, e.g. to install dependencies (#1265).
  worktree_setup?: string;
  // Passed through to Vite's `server` options for the review site, e.g. `host` (#1401).
  review?: { server?: Record<string, unknown> };
  warning?: string;
}

// Checked by hand: zod loaded 95 modules, every locale, on the loop's way to its first GitHub read.
const positiveInt = (value: unknown) => (Number.isInteger(value) && (value as number) > 0 ? undefined : 'expected a positive integer');
const string = (value: unknown) => (typeof value === 'string' ? undefined : 'expected a string');
const KEYS: Record<string, (value: unknown) => string | undefined> = {
  poll_ms: positiveInt,
  refresh_ms: positiveInt,
  watch_ms: positiveInt,
  after_pull: string,
  merge: value => (value === 'main' || value === 'train' ? undefined : 'expected "main" or "train"'),
  worktree_setup: string,
  review: value => (isTable(value) && (value.server === undefined || isTable(value.server)) ? undefined : 'expected a table with an optional server table'),
};

const fail = (reason: string, file = CONFIG_FILE) => new Error(`${file}: ${reason}`);

const read = async (file: string): Promise<string | undefined> => {
  try {
    return await readFile(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return undefined;
    }
    throw error;
  }
};

type Table = Record<string, unknown>;
const isTable = (value: unknown): value is Table => typeof value === 'object' && value !== null && !Array.isArray(value);

const merge = (base: Table, over: Table): Table =>
  Object.fromEntries([
    ...Object.entries(base),
    ...Object.entries(over).map(([key, value]) => {
      const under = base[key];
      return [key, isTable(under) && isTable(value) ? merge(under, value) : value];
    }),
  ]);

// Parsers load lazily so the config never slows startup (#274).
// Unknown keys only warn: a tf started before a PR added a key must still apply the keys it knows (#401).
export const loadConfig = async (cwd: string): Promise<Config> => {
  const root = await gitToplevel(cwd);
  const { parse, TomlError } = await import('smol-toml');
  const tableOf = async (file: string): Promise<Table> => {
    try {
      return parse((await read(path.join(root, file))) ?? '');
    } catch (error) {
      throw error instanceof TomlError ? fail(`not valid TOML at line ${error.line}`, file) : error;
    }
  };
  const shared = await tableOf(CONFIG_FILE);
  const local = await tableOf(LOCAL_CONFIG_FILE);
  const table = merge(shared, local);
  for (const [key, value] of Object.entries(table)) {
    const wrong = KEYS[key]?.(value);
    if (wrong) {
      throw fail(`${key}: ${wrong}`);
    }
  }
  const warning = (
    [
      [CONFIG_FILE, shared],
      [LOCAL_CONFIG_FILE, local],
    ] as const
  )
    .map(([file, keys]) => [file, Object.keys(keys).filter(key => !(key in KEYS))] as const)
    .filter(([, unknown]) => unknown.length > 0)
    .map(([file, unknown]) => `${file}: unknown key ${unknown.join(', ')}`)
    .join('; ');
  const config = Object.fromEntries(Object.entries(table).filter(([key]) => key in KEYS)) as Config;
  return warning ? { ...config, warning } : config;
};

const MINUTE = 60 * 1000;
// An unchanged read answers 304, which costs no rate limit, so the watch can run often.
const WATCH = 5 * 1000;

// The env vars let specs run in milliseconds. A broken config shows in the status; until it is fixed, tf keeps the defaults.
export const timing = async (cwd: string) => {
  const config = await loadConfig(cwd).catch(() => undefined);
  return {
    poll: Number(process.env.TF_POLL_MS) || config?.poll_ms || MINUTE,
    refresh: Number(process.env.TF_REFRESH_MS) || config?.refresh_ms || MINUTE,
    watch: Number(process.env.TF_WATCH_MS) || config?.watch_ms || WATCH,
  };
};
