import type { Api } from './api.js';
import { RateLimited } from './rate-limited.js';
import type * as shape from './shapes.js';
import type { Store } from './store.js';

const ITEMS = 50;
const RUNS = 100;
// Jobs are read a few runs at a time, so GitHub's limit on requests at once holds.
const AT_ONCE = 10;
const FILE = /^(?<id>\d+)\.json$/;

interface Reads {
  github: Api;
  files: Store;
  at: string;
  items: (numbers: number[]) => Promise<void>;
  run: (listed: shape.ListedRun) => Promise<void>;
  jobs: (run: shape.RunFile) => Promise<shape.RunFile['jobs']>;
  // How many runs GitHub has; 0 until it has said.
  total: () => number;
  stopped: () => boolean;
  onError: (error: unknown) => void;
}

// What GitHub had before the first read, newest first, a step at a time: the issues and pull requests, then the runs,
// then the jobs of runs without them. What is left to read is what is missing on disk.
export const history = ({ github, files, at, items, run, jobs, total, stopped, onError }: Reads) => {
  let missing: number[] | undefined;
  let page: number | undefined = 2;
  let jobless: number[] | undefined;

  const ids = async (folder: string) => (await files.list(folder)).map(name => Number(FILE.exec(name)?.groups?.id)).filter(id => id > 0);

  const readItems = async () => {
    if (!missing) {
      const known = new Set([...(await ids('issues')), ...(await ids('pull-requests'))]);
      const newest = [...known].reduce((most, id) => Math.max(most, id), 0);
      missing = Array.from({ length: newest }, (_, index) => newest - index).filter(number => !known.has(number));
    }
    const next = missing.slice(0, ITEMS);
    if (next.length > 0) {
      await items(next);
      missing = missing.slice(ITEMS);
    }
  };

  const inTurn = async <T>(all: T[], read: (one: T) => Promise<void>) => {
    for (let start = 0; start < all.length && !stopped(); start += AT_ONCE) {
      await Promise.all(all.slice(start, start + AT_ONCE).map(read));
    }
  };

  const readRuns = async () => {
    if (page === undefined || total() === 0) {
      return;
    }
    if (page === 2 && (await ids('runs')).length >= total()) {
      page = undefined;
      return;
    }
    const { data, next } = await github.get<{ workflow_runs: shape.ListedRun[] }>(`${at}/actions/runs?per_page=${RUNS}&page=${page}`, 'once');
    await inTurn(data.workflow_runs, run);
    page = next ? page + 1 : undefined;
  };

  const withoutJobs = async () => {
    const found: number[] = [];
    await inTurn(await ids('runs'), async id => {
      const known = await files.read<shape.RunFile>(`runs/${id}.json`);
      if (known?.status === 'completed' && !known.jobs) {
        found.push(id);
      }
    });
    return found.sort((a, b) => b - a);
  };

  const readJobs = async (id: number) => {
    const file = `runs/${id}.json`;
    const known = await files.read<shape.RunFile>(file);
    if (known?.status !== 'completed' || known.jobs) {
      return;
    }
    try {
      await files.write(file, { ...known, jobs: await jobs(known) });
    } catch (error) {
      if (error instanceof RateLimited) {
        throw error;
      }
      // A run GitHub no longer has the jobs of doesn't hold up the others.
      onError(error);
    }
  };

  return async () => {
    await Promise.all([readItems(), readRuns()]);
    if (page === undefined) {
      jobless ??= await withoutJobs();
      await Promise.all(jobless.slice(0, AT_ONCE).map(readJobs));
      jobless = jobless.slice(AT_ONCE);
    }
  };
};
