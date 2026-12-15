import { database, onRowChange } from './dirsql.js';

// What an entity's machine reruns on (#448): a change to one of the sync's tables, read through dirsql, or the timer,
// which stands for inputs no table holds: the clock (main's `interval_ms`), running processes and git.
export interface Inputs {
  tables?: string[];
  timer?: number;
}

const COALESCE_MS = 10;

// Every listener hears each machine's run end, so `/api/machines` reads the system tab's view again (#2536, #2701).
const ranListeners = new Set<() => void>();

export const onRan = (listener: () => void) => {
  ranListeners.add(listener);
  return () => {
    ranListeners.delete(listener);
  };
};

// A read the system tab shows changed with no machine run, such as the trains' finished runs (#2817).
export const ran = () => {
  for (const listener of ranListeners) {
    listener();
  }
};

// Machine runs under way, so the loop can tell when it is quiet (#3681).
let runsUnderWay = 0;

export const machineRunning = () => runsUnderWay > 0;

// One machine's rerun. An event only says "rerun": the machine still reads every input fresh, so a missed or doubled
// event changes nothing. Reruns never overlap; events during a run fold into one more run after it.
export const entity = (run: () => Promise<void>) => {
  let running: Promise<void> | undefined;
  let again = false;
  const loop = async () => {
    do {
      again = false;
      await run();
    } while (again);
  };
  return (): Promise<void> => {
    if (running) {
      again = true;
      return running;
    }
    runsUnderWay += 1;
    running = loop().finally(() => {
      running = undefined;
      runsUnderWay -= 1;
      ran();
    });
    return running;
  };
};

// One entity per machine, by name. `ticked` hears each machine's finished runs, counted from 1, failed ones included.
export const entities = <T extends Record<string, () => Promise<void>>>(runs: T, ticked?: (machine: string, count: number) => void) =>
  Object.fromEntries(
    Object.entries(runs).map(([name, run]) => {
      let count = 0;
      const counted = async () => {
        try {
          await run();
        } finally {
          count += 1;
          ticked?.(name, count);
        }
      };
      return [name, entity(counted)];
    }),
  ) as { [K in keyof T]: () => Promise<void> };

// Starts the entity's listeners; returns what stops them.
export const listen = (cwd: string, { tables = [], timer }: Inputs, rerun: () => void) => {
  const watched = new Set(tables);
  let waiting: NodeJS.Timeout | undefined;
  const unsubscribe =
    watched.size === 0
      ? () => undefined
      : onRowChange(database(cwd), ({ table }) => {
          if (waiting || !watched.has(table ?? '')) {
            return;
          }
          waiting = setTimeout(() => {
            waiting = undefined;
            rerun();
          }, COALESCE_MS);
        });
  const interval = timer === undefined ? undefined : setInterval(rerun, timer);
  return () => {
    unsubscribe();
    clearTimeout(waiting);
    clearInterval(interval);
  };
};
