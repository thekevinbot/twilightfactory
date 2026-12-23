import { type Api, api as makeApi, RateLimited } from './api.js';
import * as shape from './shapes.js';
import { blockedTimes } from './blocked-times.js';
import { families } from './families.js';
import { scheduler } from './cycle.js';
import { runJobs } from './run-jobs.js';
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
const TESTS = 'tests.yml';

interface Listed {
  number: number;
  updated_at: string;
}

const chunks = <T>(items: T[]) => Array.from({ length: Math.ceil(items.length / CHUNK) }, (_, index) => items.slice(index * CHUNK, (index + 1) * CHUNK));

export const startSync = (options: SyncOptions): Sync => {
  const { repo, dir, intervalMs = 5000, slowMs = 60_000, historyDays = 30, onError = () => undefined } = options;
  const [owner = '', name = ''] = repo.split('/');
  const github: Api = makeApi(options.token, options.base);
  const files = makeStore(dir);
  const at = `/repos/${repo}`;
  const jobsOf = runJobs(github, files, at);
  const read = families(github, files, at);
  const { statuses, checkRuns } = read;

  const pending = new Set<number>();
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
  // Whether GitHub's rate limit cut this cycle short, so an empty store it left isn't taken for a read one.
  let refused = false;

  const save = () => files.write('sync.json', { cursor, syncedAt, ...(pausedUntil > Date.now() ? { pausedUntil: new Date(pausedUntil).toISOString() } : {}) });

  // An event says only which pull request changed; the next read fetches it.
  const events = options.gh
    ? streams({
        gh: options.gh,
        repo,
        onEvent: (number, type) => {
          pending.add(number);
          if (type.includes('merge_conflict') || type.includes('head.changed')) {
            openDue = true;
          }
          void cycle();
        },
      })
    : undefined;

  const guard = async (family: string, work: () => Promise<void>) => {
    try {
      await work();
    } catch (error) {
      if (error instanceof RateLimited) {
        refused = true;
        if (error.reset.getTime() > pausedUntil) {
          pausedUntil = error.reset.getTime();
          await save();
        }
      }
      onError(family, error);
    }
  };

  const changedNumbers = async () => {
    const since = cursor ?? new Date(Date.now() - historyDays * 86_400_000).toISOString();
    const lists = [github.pages<Listed>(`${at}/issues?state=all&sort=updated&direction=desc&per_page=100&since=${encodeURIComponent(since)}`)];
    if (!cursor) {
      lists.push(github.pages<Listed>(`${at}/issues?state=open&per_page=100`));
    }
    const found = (await Promise.all(lists)).flatMap(list => (list.changed ? list.data : []));
    const newest = found
      .map(item => item.updated_at)
      .sort()
      .at(-1);
    return { numbers: found.map(item => item.number), newest };
  };

  const pullFiles = async (node: shape.PullNode) => {
    if (node.state !== 'OPEN') {
      return [];
    }
    const known = await files.read<{ headSha: string; files: shape.PullFile[] }>(`pull-requests/${node.number}.json`);
    if (known?.headSha === node.headRefOid && known.files.length > 0) {
      return known.files;
    }
    const listed = await github.pages<shape.ListedFile>(`${at}/pulls/${node.number}/files?per_page=100`);
    return listed.data.map(shape.listedFile);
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

  const readItems = async (numbers: number[], withOpen: boolean) => {
    const groups = chunks(numbers);
    if (groups.length === 0) {
      groups.push([]);
    }
    await Promise.all(
      groups.map(async (group, index) => {
        const open = withOpen && index === 0;
        const fields = [...group.map(shape.itemField), ...(open ? [shape.OPEN_PULLS] : []), 'defaultBranchRef { name target { oid } }'];
        const { repository } = await github.graphql<{ repository: Record<string, unknown> }>(
          `query Sync($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { ${fields.join(' ')} } }`,
          { owner, name },
        );
        const main = repository.defaultBranchRef as { name: string; target: { oid: string } } | null;
        if (main) {
          branch = main.name;
          await setMain(main.target.oid);
        }
        await Promise.all(
          group.map(async number => {
            const node = repository[`n${number}`] as shape.IssueNode | shape.PullNode | null;
            if (node?.kind === 'Issue') {
              await files.write(`issues/${number}.json`, shape.issueFile(node));
            } else if (node?.kind === 'PullRequest') {
              await files.write(`pull-requests/${number}.json`, shape.pullFile(node, await pullFiles(node)));
              openDue = true;
            }
          }),
        );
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
    const { numbers, newest } = await changedNumbers();
    const asked = [...new Set([...numbers, ...pending])];
    pending.clear();
    if (asked.length > 0 || openDue || !started) {
      const withOpen = openDue || !started;
      openDue = false;
      await readItems(asked, withOpen);
    }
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

  const runs = async () => {
    const listed = await github.get<{ workflow_runs: shape.ListedRun[] }>(`${at}/actions/runs?per_page=100`);
    const all = listed.data.workflow_runs;
    const live = all.filter(run => run.status !== 'completed');
    await Promise.all(live.map(run => checkRuns(run.head_sha)));
    const failedMain = all.find(run => run.path.endsWith(TESTS) && run.head_branch === (branch ?? 'main') && run.status === 'completed');
    if (failedMain && failedMain.conclusion !== 'success' && failedMain.head_sha !== mainSha) {
      await statuses(failedMain.head_sha);
    }
    if (!listed.changed) {
      return;
    }
    await Promise.all(
      all.map(async listedRun => {
        const run: shape.RunFile = shape.runFile(listedRun);
        const file = `runs/${run.id}.json`;
        const jobs = await jobsOf(run, await files.read<shape.RunFile>(file));
        await files.write(file, jobs ? { ...run, jobs } : run);
      }),
    );
  };

  const slow = async () => {
    if (Date.now() < slowAt) {
      return;
    }
    slowAt = Date.now() + slowMs;
    await Promise.all([guard('releases', read.releases), guard('rulesets', read.rulesets)]);
    compareDue = true;
  };

  const once = async () => {
    if (Date.now() < pausedUntil) {
      return;
    }
    refused = false;
    if (!started) {
      const known = await files.read<{ cursor?: string; syncedAt?: string }>('sync.json');
      cursor = known?.cursor;
      syncedAt = known?.syncedAt;
      const main = await files.read<{ branch?: string; sha?: string }>('main.json');
      branch = main?.branch;
      mainSha = main?.sha;
    }
    // A new head on main changes every open pull request's merge state, so the items read must see it.
    await Promise.all([guard('main', mainRef).then(() => guard('items', items)), guard('runs', runs), slow()]);
    if (mainSha) {
      const sha = mainSha;
      const compare = compareDue;
      compareDue = false;
      await Promise.all([guard('statuses', () => statuses(sha)), compare ? guard('since release', () => read.sinceRelease(sha)) : undefined]);
    }
    if (refused) {
      return;
    }
    if (!started) {
      syncedAt = new Date().toISOString();
    }
    started = true;
    // Once GitHub answers again, the pause leaves the file.
    await save();
  };

  const { cycle, stop } = scheduler(once, intervalMs);

  void cycle();

  const closing = options.socket
    ? serveSync(options.socket, numbers => {
        for (const number of numbers) {
          pending.add(number);
        }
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
      stop();
      events?.stop();
      void closing?.then(close => close());
    },
  };
};
