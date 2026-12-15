/**
 * Without trains, tf turns on auto-merge for every open pull request, so none waits on Kevin (#434, #1233). Each spec
 * runs `tf run` on a checkout whose open pull requests sit in a seeded store, as gh's sync writes them, and reads the
 * mutations tf sent GitHub (#2370, #3396).
 */
import { afterEach, describe, expect, test } from 'vitest';
import { idleGitHub } from '../../../utils/github.ts';
import { runLoop } from '../../../utils/loop.ts';
import { canMergeNow } from '../../../utils/merge-now.ts';
import { checkout } from '../../../utils/repo.ts';
import { mainRun, seedStore } from '../../../utils/store.ts';
import { openPull } from '../../../utils/train.ts';

const repo = 'acme/widgets';
const stops: (() => unknown)[] = [];
afterEach(async () => {
  for (const stop of stops.splice(0).reverse()) {
    await stop();
  }
});

interface Mutation {
  name: string;
  variables: Record<string, string>;
}

const waitFor = async <T>(
  read: () => Promise<T>,
  done: (value: T) => boolean,
  ms = 800,
) => {
  const deadline = Date.now() + ms;
  let value = await read();
  while (!done(value) && Date.now() < deadline) {
    await new Promise(resolve => {
      setTimeout(resolve, 25);
    });
    value = await read();
  }
  return value;
};

// tf's loop on `repo`, with `pulls` open in the store, each as pull-requests/<n>.json.
const loopWith = async (
  pulls: Record<number, Record<string, unknown>>,
  mergeNow?: 'clean' | 'unstable',
  name = repo,
) => {
  const { cwd, sha } = await checkout(name);
  const github = await idleGitHub(name, sha);
  stops.push(() => github.stop());
  if (mergeNow) {
    await canMergeNow(github.token, mergeNow);
  }
  const files: Record<string, unknown> = {
    'main.json': { branch: 'main', sha },
    'runs/1.json': mainRun(1, sha),
  };
  for (const [number, fields] of Object.entries(pulls)) {
    files[`pull-requests/${number}.json`] = openPull(
      name,
      Number(number),
      `issue-${number}`,
      `h${number}`,
      fields,
    );
  }
  await seedStore(cwd, files);
  const loop = await runLoop(cwd, github.env);
  stops.push(() => loop.stop());
  const mutations = async (): Promise<Mutation[]> =>
    (await github.requests())
      .filter(
        ({ absoluteUrl, body }) =>
          absoluteUrl.endsWith('/graphql') &&
          /^\s*mutation\b/.test(JSON.parse(body).query),
      )
      .map(({ body }) => {
        const { query, variables } = JSON.parse(body);
        return {
          name: /\{\s*(?<field>\w+)\(/.exec(query)?.groups?.field ?? '',
          variables,
        };
      });
  return { cwd, loop, github, mutations };
};

const mergeVars = (id: string) => ({ pullRequestId: id, mergeMethod: 'MERGE' });

/** tf turning on auto-merge for open pull requests, whether they opened before tf started or after (#434). */
describe('Auto-merge on an open pull request', () => {
  /**
   * #34 already has auto-merge, #35 has none, #36 is a draft. #35 gets the mutation, and #36 is marked ready before it
   * gets it, since no pull request waits on Kevin (#1233). #34 never gets it.
   */
  test('It turns on auto-merge for each open pull request without it, a draft after marking it ready', async () => {
    const { mutations } = await loopWith({
      34: { autoMerge: true },
      35: {},
      36: { draft: true },
    });
    const sent = await waitFor(
      mutations,
      found =>
        found.filter(({ name }) => name === 'enablePullRequestAutoMerge')
          .length >= 2,
    );
    expect(
      sent
        .filter(({ name }) => name === 'enablePullRequestAutoMerge')
        .map(({ variables }) => variables),
    ).toEqual(expect.arrayContaining([mergeVars('PR_35'), mergeVars('PR_36')]));
    expect(sent.map(({ variables }) => variables.pullRequestId)).not.toContain(
      'PR_34',
    );
    const draft = sent
      .filter(({ variables }) => variables.pullRequestId === 'PR_36')
      .map(({ name }) => name);
    expect(draft.slice(0, 2)).toEqual([
      // biome-ignore lint/security/noSecrets: a GraphQL mutation name.
      'markPullRequestReadyForReview',
      'enablePullRequestAutoMerge',
    ]);
  });

  /** A pull request the sync writes after tf started gets auto-merge too: tf reconciles on every change to the store. */
  test('It turns on auto-merge for a pull request opened after start', async () => {
    const { cwd, loop, mutations } = await loopWith({});
    await waitFor(
      async () => loop.output(),
      output => output.includes('tick'),
      400,
    );
    await seedStore(cwd, {
      'pull-requests/32.json': openPull(repo, 32, 'issue-32', 'h32'),
    });
    const sent = await waitFor(mutations, found => found.length > 0);
    expect(sent[0]).toEqual({
      name: 'enablePullRequestAutoMerge',
      variables: mergeVars('PR_32'),
    });
    expect(
      new Set(sent.map(({ variables }) => variables.pullRequestId)),
    ).toEqual(new Set(['PR_32']));
  });

  /**
   * GitHub refuses auto-merge on a pull request that can merge now: a clean one, or an unstable one whose checks that
   * aren't required fail. tf merges it at once with a merge commit, as `gh pr merge --auto` does, and reports no error
   * (#1375, #2372).
   */
  test.each(['clean', 'unstable'] as const)(
    'It merges a pull request GitHub says is %s, with a merge commit',
    async status => {
      const { loop, mutations } = await loopWith({ 33: {} }, status);
      const sent = await waitFor(mutations, found =>
        found.some(({ name }) => name === 'mergePullRequest'),
      );
      expect(sent.slice(0, 2)).toEqual([
        { name: 'enablePullRequestAutoMerge', variables: mergeVars('PR_33') },
        { name: 'mergePullRequest', variables: mergeVars('PR_33') },
      ]);
      expect(loop.errors()).not.toMatch(/status/);
    },
  );

  /** tf runs its loop in a checkout of any repository and never reaches for its own (#1118). */
  test('It turns on auto-merge for an open pull request of the repository it runs in', async () => {
    const { github, mutations } = await loopWith(
      { 35: {} },
      undefined,
      'thekevinbot/sample-repo',
    );
    const sent = await waitFor(mutations, found => found.length > 0);
    expect(sent[0]).toEqual({
      name: 'enablePullRequestAutoMerge',
      variables: mergeVars('PR_35'),
    });
    expect(
      new Set(sent.map(({ variables }) => variables.pullRequestId)),
    ).toEqual(new Set(['PR_35']));
    const urls = (await github.requests()).map(
      ({ absoluteUrl }) => absoluteUrl,
    );
    expect(
      urls.filter(
        url =>
          url.includes('/repos/') &&
          !url.includes('/repos/thekevinbot/sample-repo/'),
      ),
    ).toEqual([]);
  });
});
