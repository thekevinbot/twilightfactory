/**
 * Fix trains after their run: a fix train of one whose run failed holds its culprit until the culprit's agent answers,
 * and one whose members all left is deleted so they can ride again (#2051, #2231, #1992). Read from the sync's copy of
 * GitHub (#3396).
 */
import { describe, expect, test } from 'vitest';
import { given } from '../../../utils/given.ts';
import {
  feeder,
  openPull,
  startTrain,
  trainRun,
  trainStore,
  warmTrain,
} from '../../../utils/train.ts';
import {
  git,
  pushCommit,
  pushTrain,
  trainCheckout,
} from '../../../utils/train-git.ts';
import {
  commitsOn,
  looksAgain,
  rebuilt,
  ridersOn,
} from '../../../utils/train-outcome.ts';
import { polled, until } from '../../../utils/until.ts';

const repo = 'acme/widgets';
warmTrain(repo);
const failed = { status: 'completed', conclusion: 'failure' };

const passed = { status: 'completed', conclusion: 'success' };

// Fix train split-40-a of `pulls`, then a commit on main that changes `file`.
const behind = (pulls: number[], file: string) => async () => {
  const checkout = await trainCheckout(repo, pulls);
  const { cwd, heads } = checkout;
  const sha = pushTrain(cwd, checkout.main, heads, 'split-40-a');
  const main = pushCommit(cwd, checkout.main, 'refs/heads/main', file);
  return { ...checkout, main, sha };
};

// tf's answer on a pull request, as its agent posts one when it pushed nothing.
const answer = {
  id: 700,
  kind: 'comment',
  author: 'thekevinbot',
  body: 'Only flaky specs failed.\n\n<!-- tf:agent-comment -->',
  url: `https://github.com/${repo}/pull/12#issuecomment-700`,
  createdAt: '2026-12-14T00:20:00Z',
};

/** A fix train after its run (#2231). */
describe('A fix train after its run', () => {
  /** Its run failed, and main moved since. */
  describe('Of #12 alone', () => {
    const alone = given(behind([12], 'later.txt'));

    /**
     * split-40-a, a half of failed train #40 with #12 alone, failed, and main moved on. Once #12's agent answered the run
     * with a comment and no push, as when only flaky specs failed, it is freed: rebuilt on the newer main (#1992).
     */
    test('It rebuilds a failed fix train of one on the newer main once its agent answered the run', async () => {
      const checkout = alone();
      const { main, sha } = checkout;
      await startTrain(checkout, {
        ...trainStore(checkout, [{ number: 41, head: 'split-40-a', sha }]),
        'pull-requests/12.json': openPull(
          repo,
          12,
          'issue-12',
          feeder(checkout, 12).sha,
          {
            comments: [answer],
          },
        ),
        'runs/9.json': trainRun(repo, 9, 'split-40-a', sha, failed),
      });
      const branch = await polled(
        () =>
          ['split-40-a', 'train'].find(
            name => ![sha, ''].includes(checkout.branch(name)),
          ) ?? '',
        Boolean,
      );
      expect(commitsOn(checkout.origin, branch).has(main)).toBe(true);
      expect(ridersOn(checkout, branch)).toEqual([12]);
    });
  });

  /** #12 rode it, and its agent has pushed since. #15 waits. */
  describe('Whose culprit pushed', () => {
    const pushed = given(async () => {
      const checkout = await trainCheckout(repo, [12, 15]);
      const { cwd, main, heads } = checkout;
      const failing = heads.get(12) ?? '';
      const fix = ['refs/heads/issue-12', 'pull-12-fix.txt'] as const;
      return {
        checkout,
        sha: pushTrain(cwd, main, new Map([[12, failing]]), 'split-40-a'),
        fixed: pushCommit(cwd, failing, ...fix),
      };
    });

    /**
     * A fix train whose members all left, as when its culprit's agent pushed a fix, is deleted (#2051). That is what lets
     * the pushed pull request ride again: while its old commits sit in an open fix train, it is kept off every train.
     */
    test("It deletes a fix train whose culprit pushed a fix, and puts the culprit's new head on the regular train", async () => {
      const { checkout, sha, fixed } = pushed();
      await startTrain(checkout, {
        ...trainStore(checkout, [
          { ...feeder(checkout, 12), sha: fixed },
          feeder(checkout, 15),
          { number: 41, head: 'split-40-a', sha },
        ]),
      });
      expect(await checkout.pushed('train')).not.toBe('');
      checkout.heads.set(12, fixed);
      expect(ridersOn(checkout, 'train')).toEqual([12, 15]);
      expect(checkout.branch('split-40-a')).toBe('');
    });
  });

  /** #12 and #15 rode it. Main moved with a change #12 conflicts with, though GitHub still calls #12 clean. */
  describe('With a suspect', () => {
    const clashing = given(behind([12, 15], 'pr-12.txt'));

    /**
     * A fix train behind a main its member #12 conflicts with is rebuilt without #12, as merges only, so no bookkeeping
     * commit lands on main with it (#2234, #2270, #2727). #12 has no verdict yet, so it stays off the regular train until
     * its agent pushes. Seen 2026-12-09: two such suspects rode the next train and failed it twice.
     */
    test('It rebuilds a fix train without a suspect that conflicts with the new main, and keeps the suspect off the regular train', async () => {
      const checkout = clashing();
      const { cwd, origin, main, sha } = checkout;
      const pulls = [feeder(checkout, 12), feeder(checkout, 15)];
      const fixTrain = { number: 41, head: 'split-40-a' };
      const { output } = await startTrain(checkout, {
        ...trainStore(checkout, [
          ...pulls,
          { ...fixTrain, sha, mergeable: 'CONFLICTING' },
        ]),
        'runs/9.json': trainRun(repo, 9, 'split-40-a', sha, passed),
      });
      const half = await rebuilt(checkout, 'split-40-a', sha);
      expect(commitsOn(origin, 'split-40-a').has(main)).toBe(true);
      expect(ridersOn(checkout, 'split-40-a')).toEqual([15]);
      expect(
        git(
          origin,
          'log',
          '--format=%s',
          '--first-parent',
          'refs/heads/split-40-a',
          '--not',
          'refs/heads/main',
        ).split('\n'),
      ).toEqual(['Fix train: pull request #15 from issue-15']);
      const after = trainStore(checkout, [
        ...pulls,
        { ...fixTrain, sha: half },
      ]);
      expect(await looksAgain(cwd, output, after)).toBe(true);
      expect(ridersOn(checkout, 'train')).not.toContain(12);
    });
  });

  /** Main moved with a change #12 conflicts with, tf rebuilt the fix train without #12, and #12's agent pushed. */
  describe('Without its suspect', () => {
    const freed = given(async () => {
      const checkout = await behind([12, 15], 'pr-12.txt')();
      const { cwd, main, heads } = checkout;
      const fifteen = new Map([[15, heads.get(15) ?? '']]);
      const half = pushTrain(cwd, main, fifteen, 'split-40-a');
      const fix = ['refs/heads/issue-12', 'pr-12-fixed.txt'] as const;
      heads.set(12, pushCommit(cwd, main, ...fix));
      return { checkout, half };
    });

    /** Once the dropped suspect's agent pushed a head that merges, it rides the regular train (#2234). */
    test('It puts a dropped suspect on the regular train once its agent pushed', async () => {
      const { checkout, half } = freed();
      await startTrain(checkout, {
        ...trainStore(checkout, [
          feeder(checkout, 12),
          feeder(checkout, 15),
          { number: 41, head: 'split-40-a', sha: half },
        ]),
        'runs/9.json': trainRun(repo, 9, 'split-40-a', half, passed),
      });
      expect(await checkout.pushed('train')).not.toBe('');
      expect(ridersOn(checkout, 'train')).toContain(12);
    });
  });

  /** #12 and #15 rode it, its run passed, and it conflicts with a main that has moved since. */
  describe('In conflict with main', () => {
    const green = given(behind([12, 15], 'later.txt'));
    const looking = (checkout: ReturnType<typeof green>, open: number[]) =>
      startTrain(checkout, {
        ...trainStore(checkout, [
          ...open.map(pull => feeder(checkout, pull)),
          {
            number: 41,
            head: 'split-40-a',
            sha: checkout.sha,
            mergeable: 'CONFLICTING',
          },
        ]),
        'runs/9.json': trainRun(repo, 9, 'split-40-a', checkout.sha, passed),
      });

    /**
     * A fix train that conflicts with main can't land, so tf rebuilds it on the new main with the same pull requests, or
     * it sits blocked and its members stay off every regular train (#2050, #2462).
     */
    test('It rebuilds a fix train that conflicts with main on the new main with the same pull requests', async () => {
      const checkout = green();
      const { origin, main, sha } = checkout;
      await looking(checkout, [12, 15]);
      await rebuilt(checkout, 'split-40-a', sha);
      expect(commitsOn(origin, 'split-40-a').has(main)).toBe(true);
      expect(ridersOn(checkout, 'split-40-a')).toEqual([12, 15]);
    });

    /**
     * A fix train keeps its branch and pull request when its lowest member leaves (#2230). Renamed after the next member,
     * the rebuild pushed a branch with no pull request and no run, and that member sat on no train at all.
     */
    test('It keeps the branch of a fix train rebuilt after its lowest member left', async () => {
      const checkout = green();
      const { origin, main, sha } = checkout;
      await looking(checkout, [15]);
      await rebuilt(checkout, 'split-40-a', sha);
      expect(commitsOn(origin, 'split-40-a').has(main)).toBe(true);
      expect(ridersOn(checkout, 'split-40-a')).toEqual([15]);
      expect(
        git(
          origin,
          'for-each-ref',
          '--format=%(refname:lstrip=2)',
          'refs/heads/split-*',
        ),
      ).toBe('split-40-a');
    });
  });
});

/** Failed fix train split-40-a holds #12, #15 and #18, and #12 was pushed since. tf has split it, and GitHub refused the halves' pull requests. #20 waits for a train. */
describe('A split whose pull requests GitHub refuses', () => {
  const REFUSED = 'tf: train: a fix train has no pull request';
  const refused = given(async () => {
    const checkout = await trainCheckout(repo, [12, 15, 18, 20]);
    const { cwd, heads } = checkout;
    const sha = pushTrain(
      cwd,
      checkout.main,
      new Map([12, 15, 18].map(n => [n, heads.get(n) ?? ''])),
      'split-40-a',
    );
    const twelve = pushCommit(
      cwd,
      heads.get(12) ?? '',
      'refs/heads/issue-12',
      'pull-12-again.txt',
    );
    const { output } = await startTrain(
      checkout,
      {
        ...trainStore(checkout, [
          { ...feeder(checkout, 12), sha: twelve },
          feeder(checkout, 15),
          feeder(checkout, 18),
          feeder(checkout, 20),
          { number: 41, head: 'split-40-a', sha },
        ]),
        'runs/7.json': trainRun(repo, 7, 'split-40-a', sha, failed),
      },
      {
        answer: github =>
          github.refusePulls('No commits between main and split-40-aa'),
      },
    );
    await until(() => output().includes(REFUSED), 30_000);
    return { checkout, output };
  });

  /**
   * It must not stop every other train (#2389). Seen for hours: a fix train whose lowest member had pushed split every
   * tick, GitHub refused the halves' pull requests, and nothing else landed.
   */
  test('It still builds the regular train, and says so', async () => {
    const { checkout, output } = refused();
    expect(output()).toContain(REFUSED);
    expect(await checkout.pushed('train')).not.toBe('');
    expect(ridersOn(checkout, 'train')).toContain(20);
  });
});
