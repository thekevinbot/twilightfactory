import fs from 'node:fs';
import { parse } from 'smol-toml';

export type Row = Record<string, unknown>;

// dirsql's table shape, so the tables need no import of dirsql (#1474).
export interface Table {
  name: string;
  ddl: string;
  glob: string;
  onFile: (file: string) => Row[];
}

// biome-ignore lint/suspicious/noExplicitAny: each table checks the fields it reads, as files may be caught mid-write.
type Loose = any;

export const readJson = (file: string): Loose => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return undefined;
  }
};

export const readToml = (file: string): Loose => {
  try {
    return parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return undefined;
  }
};

export const list = (value: unknown): Loose[] => (Array.isArray(value) ? value : []);

export const text = (value: unknown) => (typeof value === 'string' ? value : null);
