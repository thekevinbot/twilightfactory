import { readFileSync } from 'node:fs';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { database, onRowChange, SETTINGS_DIR } from './dirsql.js';

export const SETTINGS_FILE = 'state.json';

export const settings = async (root: string): Promise<Record<string, unknown>> => {
  const rows = await database(root).query('SELECT key, value FROM settings');
  return Object.fromEntries(rows.map(({ key, value }) => [key as string, JSON.parse(value as string)]));
};

// Listed before they are ever set, so the settings popover can show them (#1084). Stored ones come first.
export const DEFAULTS: Record<string, unknown> = { 'auto-pickup': false };

export const listSettings = async (root: string): Promise<Record<string, unknown>> => {
  const stored = await settings(root);
  return { ...stored, ...Object.fromEntries(Object.entries(DEFAULTS).filter(([key]) => !(key in stored))) };
};

export const readSetting = async <T>(root: string, key: string, fallback: T): Promise<T> => {
  const all = await settings(root);
  return key in all ? (all[key] as T) : fallback;
};

// From the file itself: the instance may not have seen a write this process just made.
const stored = (root: string): Record<string, unknown> => {
  try {
    const parsed: unknown = JSON.parse(readFileSync(path.join(root, SETTINGS_DIR, SETTINGS_FILE), 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};

// On a busy box the store hears of a write a few ms later, and the popover reads the setting right back (#3396).
const inStore = (root: string) =>
  new Promise<void>((resolve, reject) => {
    const check = async () => {
      if (isDeepStrictEqual(await settings(root), stored(root))) {
        stop();
        resolve();
      }
    };
    const stop = onRowChange(database(root), () => void check().catch(reject));
    check().catch(reject);
  });

export const writeSetting = async (root: string, key: string, value: unknown): Promise<void> => {
  const all = { ...stored(root), [key]: value };
  await mkdir(path.join(root, SETTINGS_DIR), { recursive: true });
  const file = path.join(root, SETTINGS_DIR, SETTINGS_FILE);
  // Renamed into place, so the loop never reads half a file as every setting gone.
  const temp = `${file}.${process.pid}`;
  await writeFile(temp, `${JSON.stringify(all, null, 2)}\n`);
  await rename(temp, file);
  await inStore(root);
};
