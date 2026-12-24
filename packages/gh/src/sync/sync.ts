import { type Api, api as makeApi, RateLimited } from './api.js';
import { backoff } from './backoff.js';
import { changes } from './changes.js';
import * as shape from './shapes.js';
import { blockedTimes } from './blocked-times.js';
import { families } from './families.js';
import { history } from './history.js';
import { scheduler } from './cycle.js';
import { itemFiles } from './item-files.js';
import { runJobs } from './run-jobs.js';
import { runList } from './run-list.js';
import { store as makeStore } from './store.js';
import { serveSync } from './socket.js';
import type { SyncOptions } from './sync-options.js';
import { streams } from './streams.js';

export interface Sync {
  // Reads GitHub now, as after a write.
  cycle: () => Promise<void>;
  stop: () => void;
}

const CHUNK = 50;
const OVERLAP_MS = 60_000;

const chunks = <T>(items: T[]) => Array.from({ length: Math.ceil(items.length / CHUNK) }, (_, index) => items.slice(index * CHUNK, (index + 1) * CHUNK));

export const startSync = (options: SyncOptions): Sync => {
  const { repo, dir, intervalMs = 5000, slowMs = 60_000, historyDays = 30, onError = () => undefined } = options;
  const [owner = '', name = ''] = repo.split('/');
  const github: Api = makeApi(options.token, options.base, options.stallMs);
  const files = makeStore(dir);
  const at = `/repos/${repo}`;
  const runFiles = runJobs(github, files, at);
  const writeItems = itemFiles(github, files, at);
  const read = families(github, files, at);

  const changed = changes(github, at, historyDays);
  let cursor: string | undefined;
  // When the first full read ended, so tf tells an empty store from one not yet read.
  let syncedAt: string | undefined;
  let branch: string | undefined;
  let mainSha: string | undefined;
  let openDue = true;
  let slowAt = 0;
  // Due when main moved or the releases were read, so a comparison GitHub refuses isn't asked for on every cycle.
  let compareDue = true;
  let pausedUntil = 0;
  let started = false;
  let firstRead = options.onFirstRead;
  // An empty store is told from one not yet read by this (#3396).
  let itemsRead = false;
  // Whether the timer started this cycle. One asked for reads what is waiting after a failure too.
  let byTimer = false;
  const failures = backoff(intervalMs);
  // Whether GitHub's rate limit cut this cycle short, so an empty store it left isn't taken for a read one.
  let refused = false;
  let past: Promise<void> | undefined;
  let stopped = false;

  const save = () =>
    files.write('sync.json', {
      cursor,
      syncedAt,
      ...(pausedUntil > Date.now() ? { pausedUntil: new Date(pausedUntil).toISOString() } : {}),
      failing: failures.down(),
    });

  // An event says only which pull request changed; the next read fetches it.
  const events = options.gh
    ? streams({
        gh: options.gh,
        repo,
        onEvent: (number, type) => {
          changed.add([number]);
          if (type.includes('merge_conflict') || type.includes('head.changed')) {
            openDue = true;
          }
          // Short of calls, the next cycle reads it.
          if (!github.limits.short()) {
            void cycle();
          }
        },
      })
    : undefined;

  const guard = async (family: string, work: () => Promise<void>) => {
    if (byTimer && failures.waits(family)) {
      return;
    }
    try {
      await work();
      failures.worked(family);
    } catch (error) {
      if (error instanceof RateLimited) {
        refused = true;
        if (error.reset.getTime() > pausedUntil) {
          pausedUntil = error.reset.getTime();
          await save();
        }
      } else {
        failures.failed(family, error);
      }
      onError(family, error);
    }
  };

  const writeOpen = async (open: shape.OpenPullNode[]) => {
    const times = await blockedTimes(github, owner, name, open);
    const pullRequests = open
      .map(node => {
        const since = times.get(node.number);
        return {
          number: node.number,
          head: node.headRefOid,
          mergeable: node.mergeable.toLowerCase(),
          mergeStateStatus: node.mergeStateStatus,
          ...(since ? { blockedSince: since } : {}),
        };
      })
      .sort((a, b) => a.number - b.number);
    const known = await files.read<{ pullRequests: unknown }>('merge-states.json');
    if (JSON.stringify(known?.pullRequests) !== JSON.stringify(pullRequests)) {
      await files.write('merge-states.json', { readAt: new Date().toISOString(), pullRequests });
    }
    openDue = open.some(node => node.mergeable === 'UNKNOWN');
    events?.follow(open.map(node => node.number));
  };

  const query = async (fields: string[]) => {
    const { repository } = await github.graphql<{ repository: Record<string, unknown> }>(
      `query Sync($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { ${fields.join(' ')} } }`,
      { owner, name },
    );
    return repository;
  };

  const readItems = async (numbers: number[], withOpen: boolean) => {
    const groups = numbers.length > 0 ? chunks(numbers) : [[]];
    await Promise.all(
      groups.map(async (group, index) => {
        const open = withOpen && index === 0;
        const fields = [...group.map(shape.itemField), ...(open ? [shape.OPEN_PULLS] : []), 'defaultBranchRef { name target { oid } }'];
        const repository = await query(fields);
        const main = repository.defaultBranchRef as { name: string; target: { oid: string } } | null;
        if (main) {
          branch = main.name;
          await setMain(main.target.oid);
        }
        if (await writeItems(repository, group)) {
          openDue = true;
        }
        if (open) {
          await writeOpen((repository.open as { nodes: shape.OpenPullNode[] }).nodes);
        }
      }),
    );
  };

  const setMain = async (sha: string) => {
    if (sha !== mainSha) {
      mainSha = sha;
      openDue = true;
      compareDue = true;
    }
    await files.write('main.json', { branch, sha });
  };

  const items = async () => {
    const newest = await changed.list(cursor);
    await changed.take(async numbers => {
      if (numbers.length > 0 || openDue || !started) {
        await readItems(numbers, openDue || !started);
      }
    });
    itemsRead = true;
    if (newest) {
      const next = new Date(Date.parse(newest) - OVERLAP_MS).toISOString();
      if (!cursor || next > cursor) {
        cursor = next;
        await save();
      }
    }
  };

  const mainRef = async () => {
    const ref = await github.get<{ object: { sha: string } }>(`${at}/git/ref/heads/${branch ?? 'main'}`);
    if (ref.changed) {
      await setMain(ref.data.object.sha);
    }
  };

  const runs = runList({ github, at, main: () => ({ branch, sha: mainSha }), write: runFiles.write, ...read });

  const readPast = history({
    github,
    files,
    at,
    items: async numbers => {
      await writeItems(await query(numbers.map(shape.itemField)), numbers);
    },
    run: runFiles.write,
    jobs: runFiles.fill,
    total: runs.total,
    stopped: () => stopped,
    onError: error => onError('history', error),
  });

  const slow = async () => {
    if (Date.now() < slowAt) {
      return;
    }
    slowAt = Date.now() + slowMs;
    await Promise.all([guard('releases', read.releases), guard('rulesets', read.rulesets)]);
    compareDue = true;
  };

  // Beside the cycles, so a write never waits for old runs.
  const fillPast = () => {
    if (!(past || stopped) && github.limits.half()) {
      past = guard('history', readPast).finally(() => {
        past = undefined;
      });
    }
  };

  const once = async (timed: boolean) => {
    if (Date.now() < pausedUntil) {
      return;
    }
    refused = false;
    byTimer = timed;
    github.limits.begin();
    if (!started) {
      const known = await files.read<{ cursor?: string; syncedAt?: string }>('sync.json');
      cursor = known?.cursor;
      syncedAt = known?.syncedAt;
      const main = await files.read<{ branch?: string; sha?: string }>('main.json');
      branch = main?.branch;
      mainSha = main?.sha;
    }
    // A new head on main changes every open pull request's merge state, so the items read must see it.
    await Promise.all([guard('main', mainRef).then(() => guard('items', items)), guard('runs', runs.read), slow()]);
    if (mainSha) {
      const sha = mainSha;
      const compare = compareDue;
      compareDue = false;
      await Promise.all([guard('statuses', () => read.statuses(sha)), compare ? guard('since release', () => read.sinceRelease(sha)) : undefined]);
    }
    if (refused || !itemsRead) {
      await save();
      return;
    }
    if (!started) {
      syncedAt = new Date().toISOString();
    }
    started = true;
    // Once GitHub answers again, the pause leaves the file.
    await save();
    firstRead?.();
    firstRead = undefined;
    fillPast();
  };

  const { cycle, stop } = scheduler(once, () => Math.max(intervalMs, github.limits.spacing()));

  void cycle();

  const closing = options.socket
    ? serveSync(options.socket, numbers => {
        changed.add(numbers);
        // A write to no item may have cut a release.
        if (numbers.length === 0) {
          slowAt = 0;
        }
        return cycle();
      })
    : undefined;

  return {
    cycle,
    stop: () => {
      stopped = true;
      stop();
      events?.stop();
      void closing?.then(close => close());
    },
  };
};
