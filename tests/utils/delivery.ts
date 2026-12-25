import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, onTestFinished } from 'vitest';
import { idleGitHub } from './github.ts';
import { startedLoop } from './loop.ts';
import { mainRun, seedStore } from './store.ts';
import { openPull, takeWarm, trainRules } from './train.ts';
import { git, trainCheckout } from './train-git.ts';
import { until } from './until.ts';

export const repo = 'acme/widgets';
export const STATE_FILE = '.state/agent/agent.json';
export const PR_STATE_FILE = '.state/pr/agent.json';

interface Sent {
  method: string;
  absoluteUrl: string;
  body: string;
}

const sentTo = (sent: Sent[], method: string, route: string) =>
  sent
    .filter(
      request =>
        request.method === method &&
        request.absoluteUrl.endsWith(`/repos/${repo}${route}`),
    )
    .map(({ body }) => JSON.parse(body));

export const autoMerged = (sent: Sent[]) =>
  sent.some(
    ({ absoluteUrl, body }) =>
      absoluteUrl.endsWith('/graphql') &&
      /enablePullRequestAutoMerge/.test(JSON.parse(body).query),
  );

// A commit in `dir` that writes `text` to `file`, with one message paragraph per entry in `messages`.
export const commit = (
  dir: string,
  file: string,
  text: string,
  ...messages: string[]
) => {
  mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  writeFileSync(path.join(dir, file), text);
  git(dir, 'add', file);
  git(dir, 'commit', '-q', ...messages.flatMap(message => ['-m', message]));
  return git(dir, 'rev-parse', 'HEAD');
};

export interface Finished {
  merge?: 'main' | 'train';
  // Whose agent finished: the issue's, or the pull request's on the same branch.
  agent?: 'issue' | 'pull';
  // The agent's commits.
  commits: (dir: string) => void;
  // The head of a pull request already open on the branch, after `commits`.
  open?: (dir: string) => string;
  state?: Record<string, unknown>;
  // Anything else on disk before the loop starts, such as a pre-push hook or someone else's push.
  before?: (made: { cwd: string; origin: string }) => void;
  // Fields of the open pull request as the sync stores it, such as its mergeable state.
  pull?: Record<string, unknown>;
  // Other files in the sync's store, given the open pull request's head.
  store?: (open?: string) => Record<string, unknown>;
  // How often the loop ticks with nothing new, for specs that wait on a tick that changes nothing.
  refreshMs?: number;
}

export const issue12 = (labels: string[], more = {}) => ({
  number: 12,
  title: 'Issue 12',
  body: '',
  state: 'open',
  labels,
  author: 'thekevinbot',
  url: `https://github.com/${repo}/issues/12`,
  createdAt: '2026-12-14T00:00:00Z',
  ...more,
});

// Issue #12, claimed, or its pull request #40, with an agent done in its worktree after `commits`. What it returns puts
// them in the store, which is when tf first sees them.
const agentDone = async ({
  merge = 'main',
  agent = 'issue',
  commits,
  open: openAt,
  state = {},
  before,
  refreshMs,
  pull = {},
  store = () => ({}),
}: Finished) => {
  const stateFile = agent === 'issue' ? STATE_FILE : PR_STATE_FILE;
  const made = await trainCheckout(repo, []);
  const { cwd } = made;
  git(cwd, 'config', 'core.hooksPath', path.join(cwd, '.git', 'hooks'));
  writeFileSync(
    path.join(cwd, '.twilightfactory.toml'),
    `merge = "${merge}"\n`,
  );
  const main = git(cwd, 'rev-parse', 'HEAD');
  const dir = path.join(cwd, '.worktrees/issue-12');
  git(cwd, 'worktree', 'add', '-q', dir, '-b', 'issue-12', 'origin/main');
  commits(dir);
  const open = openAt?.(dir);
  mkdirSync(path.dirname(path.join(dir, stateFile)), { recursive: true });
  writeFileSync(
    path.join(dir, stateFile),
    `${JSON.stringify({ state: 'complete', tries: 1, ...state })}\n`,
  );
  before?.(made);
  return async () => {
    const warm = takeWarm(
      cwd,
      waiting => waiting.merge === merge && waiting.refreshMs === refreshMs,
    );
    const github = warm?.github ?? (await idleGitHub(repo, main));
    await seedStore(cwd, {
      ...(merge === 'train' ? trainRules : {}),
      'main.json': { branch: 'main', sha: main },
      'runs/1.json': mainRun(1, main),
      [`statuses/${main}.json`]: { sha: main, statuses: [] },
      'issues/12.json': issue12(agent === 'issue' ? ['claim'] : []),
      ...(open
        ? {
            'pull-requests/40.json': openPull(repo, 40, 'issue-12', open, {
              fixes: [12],
              ...pull,
            }),
          }
        : {}),
      ...store(open),
    });
    const loop =
      warm?.loop ??
      (await startedLoop(cwd, {
        ...github.env,
        ...(refreshMs ? { TF_REFRESH_MS: String(refreshMs) } : {}),
      }));
    if (!warm) {
      onTestFinished(async () => {
        loop.stop();
        await github.stop();
      });
    }
    const sent = (method: string, route: string) => async () =>
      sentTo(await github.requests(), method, route);
    return {
      ...made,
      dir,
      github,
      loop,
      // Resolves once the agents' tick has run `count` more times.
      ticks: (count: number) => {
        const done = () =>
          (loop.output().match(/^tick: agents \d+$/gm) ?? []).length;
        const target = done() + count;
        return until(() => done() >= target);
      },
      stateFile: path.join(dir, stateFile),
      head: git(dir, 'rev-parse', 'HEAD'),
      opened: sent('POST', '/pulls'),
      edited: sent('PATCH', '/pulls/40'),
      closed: sent('PATCH', '/issues/12'),
      filed: sent('POST', '/issues'),
      linked: sent('POST', '/issues/12/dependencies/blocked_by'),
      // On the issue, and on its pull request.
      commented: async () => [
        ...(await sent('POST', '/issues/12/comments')()),
        ...(await sent('POST', '/issues/40/comments')()),
      ],
    };
  };
};

// The git work is done before each test of the describe, as it took up to half of a test's second.
export const finished = (options: Finished) => {
  let ready: Awaited<ReturnType<typeof agentDone>> | undefined;
  beforeEach(async () => {
    ready = await agentDone(options);
  }, 60_000);
  return () => {
    if (!ready) {
      throw new Error('not in a test');
    }
    return ready();
  };
};
