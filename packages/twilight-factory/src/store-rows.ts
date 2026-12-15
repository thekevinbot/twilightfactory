// What each family of the sync's copy shares: how its rows read, and how a change fires as one of GH's events.

export type Row = Record<string, unknown>;
export type Query = (sql: string, params?: unknown[]) => Promise<Row[]>;
export type Fire = (type: string, key: string, data: unknown) => void;

// One family of tables: what it reads, the events a change between two reads fires, and what GH's first poll fired.
export interface Family<S> {
  tables: string[];
  read: (query: Query) => Promise<S>;
  changes: (before: S, now: S, fire: Fire, started: number) => void;
  replay: (state: S, type: string, fire: Fire) => void;
}

export const text = (value: unknown) => (typeof value === 'string' ? value : '');

const list = (value: unknown): unknown[] => {
  if (Array.isArray(value)) {
    return value;
  }
  try {
    const parsed = JSON.parse(text(value) || '[]') as unknown;
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

export const numbers = (value: unknown) => list(value).filter((each): each is number => typeof each === 'number');

export const labelsOf = (value: unknown) =>
  list(value)
    .map(each => (typeof each === 'string' ? each : text((each as { name?: unknown })?.name)))
    .toSorted();

export const after = (at: unknown, started: number) => Date.parse(text(at)) >= started;
