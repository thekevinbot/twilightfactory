/**
 * Every `/api` route of the review site answers in under 0.1 s, the ones that read or write GitHub included (#3660).
 * Kevin: "Most functions in tf, including those that depend on external endpoints, should resolve in under .1s." The
 * page waits on these, so a slow one is a slow click. Each goes through the review server, as the page's own calls do.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, test } from 'vitest';
import { medianOf, timed } from '../../utils/budget.ts';
import { merged } from '../../utils/history.ts';
import { tfStatus } from '../../utils/loop.ts';
import { mainRun, storedIssue } from '../../utils/store.ts';
import { openPull } from '../../utils/train.ts';
import { git } from '../../utils/train-git.ts';
import { sharedLoop } from '../../utils/warm-loop.ts';
import { serveWebPane } from '../../utils/web-pane.ts';

const BUDGET_MS = 100;
// Enough for each write that marks one to take a fresh one on every run.
const FLAGS = Array.from({ length: 24 }, (_, index) =>
  (0xf1_a9_00_00 + index).toString(16),
);
const [HASH = ''] = FLAGS;
const repo = 'acme/widgets';

let head = '';

// Pull request #50 merged, with review flags on it on main. Main passed its tests and never released, and issue #91 is
// open. Pushes go to a bare repository on disk.
const tf = sharedLoop(repo, async ({ cwd, env, seed }) => {
  const origin = `${cwd}.git`;
  git(cwd, 'init', '-q', '--bare', origin);
  git(cwd, 'config', 'remote.origin.pushurl', origin);
  merged(cwd, 'issue-50', 50, '2026-12-13T00:00:00Z');
  const commit = git(cwd, 'rev-parse', 'issue-50');
  for (const hash of FLAGS) {
    const flag = path.join(cwd, '.tf', 'review', hash);
    mkdirSync(flag, { recursive: true });
    writeFileSync(
      path.join(flag, 'comment.toml'),
      `target = "pr"\ncommit = "${commit}"\nlevel = 4\ncomment = "A flag."\nsource = "issue #50"\ncreated = 2026-12-13T00:00:00Z\n`,
    );
  }
  git(cwd, 'add', '.tf');
  git(cwd, 'commit', '-q', '-m', 'flags');
  git(cwd, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  head = git(cwd, 'rev-parse', 'HEAD');
  await seed({
    'main.json': { branch: 'main', sha: head },
    'runs/1.json': mainRun(1, head),
    [`statuses/${head}.json`]: { sha: head, statuses: [] },
    'releases/releases.json': [],
    'issues/91.json': storedIssue(repo, 91),
    'pull-requests/50.json': openPull(repo, 50, 'issue-50', commit, {
      state: 'merged',
    }),
  });
  await tfStatus(cwd, env, 15_000);
});

let url = '';
beforeAll(async () => {
  const { cwd, env } = tf();
  const site = await serveWebPane({ cwd, env });
  ({ url } = site);
  return site.stop;
}, 60_000);

// A route's whole answer, or a stream's first event: what the page waits on.
const answer = async (route: string, init?: RequestInit) => {
  const response = await fetch(`${url}api/${route}`, init);
  if (response.headers.get('content-type')?.includes('event-stream')) {
    const reader = response.body?.getReader();
    await reader?.read();
    await reader?.cancel();
  } else {
    await response.arrayBuffer();
  }
  return response.status;
};

let used = 0;
// `{flag}` in a route is a review flag no earlier run named, and `{head}` main's head.
const filled = (route: string) =>
  route.replace('{head}', head).replace('{flag}', () => {
    used += 1;
    return FLAGS[used] ?? '';
  });

const measure = async (route: string, init?: RequestInit) => {
  const statuses = new Set<number>();
  const ms = await medianOf(() =>
    timed(async () => {
      statuses.add(await answer(filled(route), init));
    }),
  );
  return { ms, statuses: [...statuses] };
};

/** What the page reads: the pane, the tabs, the review cards, the files and the chat. */
describe('A route that reads', () => {
  /**
   * Each on its own, so a slow one names itself. None asks GitHub: an open page repeats these every few seconds on the
   * one token tf and its agents share (#2268), and the sync is GitHub's one reader.
   */
  // biome-ignore-start lint/security/noSecrets: routes, not secrets.
  test.each([
    ['state'],
    ['status'],
    ['pane'],
    ['issue?number=91'],
    ['issues'],
    ['issues?state=all&search=open'],
    ['machine?kind=issue&number=91'],
    ['settings'],
    ['agents'],
    ['reviews'],
    ['reviews/changed?seen=-1'],
    [`reviews/${HASH}/diff`],
    [`reviews/${HASH}/pull-request`],
    ['system'],
    ['analytics'],
    ['openings'],
    ['bug-issues'],
    ['failing?since=2026-12-01'],
    ['flakes?since=2026-12-01'],
    ['prompt?kind=issue&number=91'],
    ['active'],
    ['notices'],
    ['machines'],
    ['files/'],
    ['chat/stream'],
  ])(
    // biome-ignore-end lint/security/noSecrets: routes, not secrets.
    'GET /api/%s',
    async route => {
      const { github } = tf();
      const before = (await github.requests()).length;
      const { ms, statuses } = await measure(route);
      expect(statuses).toEqual([200]);
      const asked = (await github.requests()).slice(before);
      expect(asked.map(({ absoluteUrl }) => absoluteUrl)).toEqual([]);
      expect(ms).toBeLessThan(BUDGET_MS);
    },
  );
});

/** What the page changes: the pane's keys and buttons, the review cards and the trains tab. */
describe('A route that writes', () => {
  /** GitHub takes each write at once, so what is left is tf's own time. */
  // biome-ignore-start lint/security/noSecrets: routes, not secrets.
  test.each([
    ['settings?key=theme&value=%22light%22'],
    ['dispatch?kind=plain'],
    ['issues/91/start'],
    ['issues/91/icebox'],
    ['issues/91/thaw'],
    ['issues/91/close'],
    ['train/start?pulls=92'],
    ['reviews/{flag}/reviewed'],
    ['reviews/reviewed?hashes={flag}'],
    ['reviews/{flag}/issue'],
    ['release?sha={head}'],
  ])(
    // biome-ignore-end lint/security/noSecrets: routes, not secrets.
    'POST /api/%s',
    async route => {
      const { ms, statuses } = await measure(route, {
        method: 'POST',
        body: JSON.stringify({ text: 'Change this.' }),
      });
      expect(statuses).toEqual([200]);
      expect(ms).toBeLessThan(BUDGET_MS);
    },
  );
});
