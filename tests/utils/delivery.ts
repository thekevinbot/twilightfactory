import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { onTestFinished } from 'vitest';
import { idleGitHub } from './github.ts';
import { runLoop } from './loop.ts';
import { mainRun, seedStore } from './store.ts';
import { openPull, trainRules } from './train.ts';
import { git, trainCheckout } from './train-git.ts';

export const repo = 'acme/widgets';
export const WAIT_MS = 700;
export const STATE_FILE = '.state/agent/agent.json';

interface Sent {
  method: string;
  absoluteUrl: string;
  body: string;
}

export const until = async (
  found: () => Promise<boolean> | boolean,
  ms: number,
) => {
  const deadline = Date.now() + ms;
  while (!(await found()) && Date.now() < deadline) {
    await new Promise(resolve => {
      setTimeout(resolve, 10);
    });
  }
  return found();
};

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
  // Commits on main before the issue's branch starts from it.
  onMain?: (cwd: string) => void;
  // The agent's commits.
  commits: (dir: string) => void;
  // The head of a pull request already open on the branch, after `commits`.
  open?: (dir: string) => string;
  state?: Record<string, unknown>;
}

// Issue #12, claimed, with an agent done in its worktree after `commits`.
export const finished = async ({
  merge = 'main',
  onMain,
  commits,
  open: openAt,
  state = {},
}: Finished) => {
  const made = await trainCheckout(repo, []);
  const { cwd } = made;
  writeFileSync(
    path.join(cwd, '.twilightfactory.toml'),
    `merge = "${merge}"\n`,
  );
  if (onMain) {
    onMain(cwd);
    git(cwd, 'push', '-q', 'origin', 'HEAD:main');
    git(cwd, 'fetch', '-q', 'origin');
  }
  const main = git(cwd, 'rev-parse', 'HEAD');
  const dir = path.join(cwd, '.worktrees/issue-12');
  git(cwd, 'worktree', 'add', '-q', dir, '-b', 'issue-12', 'origin/main');
  commits(dir);
  const open = openAt?.(dir);
  mkdirSync(path.dirname(path.join(dir, STATE_FILE)), { recursive: true });
  writeFileSync(
    path.join(dir, STATE_FILE),
    `${JSON.stringify({ state: 'complete', tries: 1, ...state })}\n`,
  );
  const github = await idleGitHub(repo, main);
  await seedStore(cwd, {
    ...(merge === 'train' ? trainRules : {}),
    'main.json': { branch: 'main', sha: main },
    'runs/1.json': mainRun(1, main),
    [`statuses/${main}.json`]: { sha: main, statuses: [] },
    'issues/12.json': {
      number: 12,
      title: 'Issue 12',
      body: '',
      state: 'open',
      labels: ['claim'],
      author: 'thekevinbot',
      url: `https://github.com/${repo}/issues/12`,
      createdAt: '2026-12-14T00:00:00Z',
    },
    ...(open
      ? {
          'pull-requests/40.json': openPull(repo, 40, 'issue-12', open, {
            closes: [12],
          }),
        }
      : {}),
  });
  const loop = await runLoop(cwd, github.env);
  onTestFinished(async () => {
    loop.stop();
    await github.stop();
  });
  const sent = (method: string, route: string) => async () =>
    sentTo(await github.requests(), method, route);
  return {
    ...made,
    dir,
    github,
    head: git(dir, 'rev-parse', 'HEAD'),
    opened: sent('POST', '/pulls'),
    edited: sent('PATCH', '/pulls/40'),
  };
};
