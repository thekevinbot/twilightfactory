/**
 * Without trains, tf turns on auto-merge for every open pull request, so none waits on Kevin (#434, #1233). Each spec
 * runs `tf run` on a checkout whose open pull requests sit in a seeded store, as gh's sync writes them, and reads the
 * mutations tf sent GitHub (#2370, #3396).
 */
import { describe, expect, test } from 'vitest';
import {
  canMergeNow,
  REFUSED,
  refuseAutoMerge,
} from '../../../utils/merge-now.ts';
import { mainRun, seedStore } from '../../../utils/store.ts';
import { openPull, startTrain, warmTrain } from '../../../utils/train.ts';
import { trainCheckout } from '../../../utils/train-git.ts';

const repo = 'acme/widgets';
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
  answer: (token: string) => Promise<unknown> = async () => undefined,
  name = repo,
) => {
  const checkout = await trainCheckout(name, []);
  const { cwd, main: sha } = checkout;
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
  const loop = await startTrain(checkout, files, {
    answer: ({ token }) => answer(token),
  });
  const { github } = loop;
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
  warmTrain(repo, { merge: 'main' });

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
      const { loop, mutations } = await loopWith({ 33: {} }, token =>
        canMergeNow(token, status),
      );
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

  /**
   * GitHub refuses auto-merge on #1 and #3. tf reports each by its number, and #2 still gets it, so a pull request in
   * trouble never holds up the rest (#1597). Two are refused as tf goes over them newest first, then oldest first.
   */
  test('Pull requests GitHub refuses are reported, and the one between them still gets auto-merge', async () => {
    const { loop, mutations } = await loopWith(
      { 1: {}, 2: {}, 3: {} },
      async token => {
        await refuseAutoMerge(token, 'PR_1');
        await refuseAutoMerge(token, 'PR_3');
      },
    );
    const reported = () =>
      [...loop.output().matchAll(/(?<=^tf: pull request #)\d+(?=: )/gm)]
        .map(([number]) => number)
        .toSorted();
    const sent = await waitFor(
      mutations,
      found =>
        found.some(({ variables }) => variables.pullRequestId === 'PR_2') &&
        reported().length === 2,
    );
    expect(sent.map(({ variables }) => variables)).toContainEqual(
      mergeVars('PR_2'),
    );
    expect(reported()).toEqual(['1', '3']);
    expect(loop.output()).toContain(REFUSED);
  });
});

/** A checkout of a repository other than the one the other specs use (#1118). */
describe('Auto-merge in another repository', () => {
  const other = 'thekevinbot/sample-repo';
  warmTrain(other, { merge: 'main' });

  /** tf runs its loop in a checkout of any repository and never reaches for its own (#1118). */
  test('It turns on auto-merge for an open pull request of the repository it runs in', async () => {
    const { github, mutations } = await loopWith({ 35: {} }, undefined, other);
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
        url => url.includes('/repos/') && !url.includes(`/repos/${other}/`),
      ),
    ).toEqual([]);
  });
});
