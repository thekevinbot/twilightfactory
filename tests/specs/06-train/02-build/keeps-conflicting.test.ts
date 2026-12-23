/**
 * A pull request that keeps conflicting with main: it has merged main in once and conflicts again. A newer pull request
 * that would conflict with it waits for it rather than landing first and making it conflict once more, while one that
 * wouldn't rides the train (#2844). Read from the sync's copy of GitHub (#3396).
 */
import { describe, expect, test } from 'vitest';
import {
  feeder,
  startTrain,
  trainStore,
  warmTrain,
} from '../../../utils/train.ts';
import { git, pushCommit, trainCheckout } from '../../../utils/train-git.ts';

const repo = 'acme/widgets';
warmTrain(repo);

const contains = (origin: string, sha: string, ref: string) => {
  try {
    git(origin, 'merge-base', '--is-ancestor', sha, ref);
    return true;
  } catch {
    return false;
  }
};

/** #12 merged main in and conflicts with main again. Newer #15 changes the same file as #12; newer #18 another. */
describe('A pull request that keeps conflicting with main', () => {
  /** The train goes with #18 alone, and its pull request names no #15. */
  test('It holds a newer clashing pull request off the train while an older one that merged main in conflicts', async () => {
    const checkout = await trainCheckout(repo, [12], { clash: [12] });
    const { cwd, origin, heads } = checkout;
    const between = await pushCommit(
      cwd,
      checkout.main,
      'refs/heads/main',
      'between.txt',
    );
    git(cwd, 'checkout', '-q', '--detach', heads.get(12) ?? '');
    git(
      cwd,
      'merge',
      '-q',
      '--no-ff',
      '-m',
      'Merge main into issue-12',
      between,
    );
    git(cwd, 'push', '-q', '--force', 'origin', 'HEAD:refs/pull/12/head');
    heads.set(12, git(cwd, 'rev-parse', 'HEAD'));
    git(cwd, 'checkout', '-q', 'main');
    const main = await pushCommit(cwd, between, 'refs/heads/main', 'clash.txt');
    heads.set(
      15,
      await pushCommit(cwd, main, 'refs/pull/15/head', 'clash.txt'),
    );
    heads.set(
      18,
      await pushCommit(cwd, main, 'refs/pull/18/head', 'pr-18.txt'),
    );
    const moved = { ...checkout, main };
    const { github } = await startTrain(
      moved,
      trainStore(moved, [
        feeder(moved, 12, 'CONFLICTING'),
        feeder(moved, 15),
        feeder(moved, 18),
      ]),
    );
    const train = await checkout.pushed('train', 800);
    expect(
      [main, ...[18, 15, 12].map(pull => heads.get(pull) ?? '')].map(sha =>
        contains(origin, sha, train),
      ),
    ).toEqual([true, true, false, false]);
    const deadline = Date.now() + 400;
    const body = async () =>
      (await github.requests())
        .filter(
          ({ method, absoluteUrl }) =>
            method === 'POST' && absoluteUrl.endsWith('/pulls'),
        )
        .map(({ body: sent }) => JSON.parse(sent))
        .find(({ head }) => head === 'train')?.body as string | undefined;
    while ((await body()) === undefined && Date.now() < deadline) {
      await new Promise(resolve => {
        setTimeout(resolve, 25);
      });
    }
    expect(await body()).toBeDefined();
    expect(await body()).not.toContain('#15');
  });
});
