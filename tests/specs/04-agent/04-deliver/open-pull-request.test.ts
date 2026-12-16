/**
 * An issue agent that finishes with commits: tf pushes its branch and opens a ready pull request that fixes the issue
 * (#1207). Without trains auto-merge goes on right after (#913); under trains a train lands it, so it gets none (#1802).
 * Claimed issue #12 sits in the sync's store, its worktree holds the agent's commits, and GitHub answers only writes
 * (#3396).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { trainRules } from '../../../utils/train.ts';
import { git, trainCheckout } from '../../../utils/train-git.ts';
import { idleGitHub } from '../../../utils/github.ts';
import { runLoop } from '../../../utils/loop.ts';
import { mainRun, seedStore } from '../../../utils/store.ts';
import { onTestFinished } from 'vitest';

const repo = 'acme/widgets';

interface Sent {
  method: string;
  absoluteUrl: string;
  body: string;
}

const until = async (found: () => Promise<boolean> | boolean, ms: number) => {
  const deadline = Date.now() + ms;
  while (!(await found()) && Date.now() < deadline) {
    await new Promise(resolve => {
      setTimeout(resolve, 10);
    });
  }
  return found();
};

const opened = (sent: Sent[]) =>
  sent
    .filter(
      ({ method, absoluteUrl }) =>
        method === 'POST' && absoluteUrl.endsWith(`/repos/${repo}/pulls`),
    )
    .map(({ body }) => JSON.parse(body));

const autoMerged = (sent: Sent[]) =>
  sent.some(
    ({ absoluteUrl, body }) =>
      absoluteUrl.endsWith('/graphql') &&
      /enablePullRequestAutoMerge/.test(JSON.parse(body).query),
  );

// Issue #12, claimed, with an agent done in its worktree after one commit per model in `models`.
const finished = async (merge: 'main' | 'train', models: string[]) => {
  const made = await trainCheckout(repo, []);
  const { cwd, main } = made;
  writeFileSync(
    path.join(cwd, '.twilightfactory.toml'),
    `merge = "${merge}"\n`,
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
  });
  const dir = path.join(cwd, '.worktrees/issue-12');
  git(cwd, 'worktree', 'add', '-q', dir, '-b', 'issue-12', 'origin/main');
  let head = '';
  for (const [index, model] of models.entries()) {
    writeFileSync(path.join(dir, `${index}.txt`), `${index}\n`);
    git(dir, 'add', `${index}.txt`);
    git(dir, 'commit', '-q', '-m', `Change ${index}`, '-m', `Model: ${model}`);
    head = git(dir, 'rev-parse', 'HEAD');
  }
  mkdirSync(path.join(dir, '.state/agent'), { recursive: true });
  writeFileSync(
    path.join(dir, '.state/agent/agent.json'),
    `${JSON.stringify({ state: 'complete', tries: 1 })}\n`,
  );
  const loop = await runLoop(cwd, github.env);
  onTestFinished(async () => {
    loop.stop();
    await github.stop();
  });
  return { ...made, github, head };
};

/** An issue's agent that finished with commits. */
describe('A finished issue agent', () => {
  /**
   * The pull request targets main from `issue-12`, takes the issue's title, opens ready and says `Fixes #12`. The models
   * behind the commits go in one `Model:` line, each named once in order (#1359). Without trains, auto-merge goes on.
   */
  test('has its branch pushed and a pull request opened that fixes the issue, names its models and has auto-merge on', async () => {
    const { github, branch, head } = await finished('main', [
      'anthropic/claude-opus-5-5',
      'anthropic/claude-sonnet-5',
      'anthropic/claude-opus-5-5',
    ]);
    expect(
      await until(async () => autoMerged(await github.requests()), 600),
    ).toBe(true);
    expect(branch('issue-12')).toBe(head);
    const [pull] = opened(await github.requests());
    expect(pull).toMatchObject({
      head: 'issue-12',
      base: 'main',
      title: 'Issue 12',
    });
    expect(pull.draft ?? false).toBe(false);
    expect(pull.body).toContain('Fixes #12');
    expect(pull.body).toMatch(
      /^Model: anthropic\/claude-opus-5-5, anthropic\/claude-sonnet-5$/m,
    );
  });

  /** Under trains a train lands the pull request, so tf opens it ready without auto-merge (#1802, #1864). */
  test('under merge = train opens a ready pull request that fixes the issue, without auto-merge', async () => {
    const { github } = await finished('train', ['anthropic/claude-opus-5-5']);
    expect(
      await until(async () => opened(await github.requests()).length > 0, 600),
    ).toBe(true);
    const [pull] = opened(await github.requests());
    expect(pull).toMatchObject({ head: 'issue-12', base: 'main' });
    expect(pull.body).toContain('Fixes #12');
    expect(autoMerged(await github.requests())).toBe(false);
  });
});
