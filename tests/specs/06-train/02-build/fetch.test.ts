/**
 * Before it builds, tf fetches the open pull requests and trains into its checkout. One thing git can't fetch, or a
 * slow build of tf itself, must not hold up the train. Read from the sync's copy of GitHub (#3396), against a bare
 * origin on disk.
 */
import { existsSync } from 'node:fs';
import {
  appendFile,
  mkdir,
  mkdtemp,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import {
  feeder,
  startTrain,
  trainStore,
  warmTrain,
} from '../../../utils/train.ts';
import { git, pushCommit, trainCheckout } from '../../../utils/train-git.ts';

const repo = 'acme/widgets';
warmTrain(repo, { refreshMs: 100 });

const WAIT_MS = 800;

// The pull request heads merged into origin's `train`.
const riders = (origin: string) =>
  git(origin, 'log', '--first-parent', '--merges', '--format=%P', 'train')
    .split('\n')
    .filter(Boolean)
    .map(parents => parents.split(' ')[1]);

/** One bad ref, on origin or in the checkout, beside pull requests that are fine (#2238, #3633). */
describe('What git cannot fetch', () => {
  /**
   * GitHub can list a pull request a second before its head can be fetched. That one missing head once failed the whole
   * build (#2238). Now the train goes without it, and it rides a later one.
   */
  test('A pull request whose head is not there yet waits, and the train is built from the others', async () => {
    const checkout = await trainCheckout(repo, [12]);
    const { origin, heads } = checkout;
    const author = await mkdtemp(path.join(tmpdir(), 'tf-author-'));
    git(author, 'clone', '-q', origin, '.');
    git(author, 'commit', '-q', '--allow-empty', '-m', 'pull request 15');
    const late = git(author, 'rev-parse', 'HEAD');
    await startTrain(
      checkout,
      trainStore(checkout, [
        feeder(checkout, 12),
        { number: 15, head: 'issue-15', sha: late },
      ]),
    );
    await checkout.pushed('train', WAIT_MS);
    expect(riders(origin)).toEqual([heads.get(12)]);
  });

  /**
   * A git process that was killed leaves its lock on a branch, and every fetch then failed on it for 45 minutes (#3633).
   * tf clears a lock an hour old and builds the train.
   */
  test('A lock left behind by a dead git process does not stop the train', async () => {
    const checkout = await trainCheckout(repo, [12]);
    const { cwd, origin, main } = checkout;
    git(origin, 'update-ref', 'refs/heads/train-3', main);
    const refs = path.join(cwd, '.git/refs/remotes/origin');
    const lock = path.join(refs, 'train-3.lock');
    await mkdir(refs, { recursive: true });
    await writeFile(lock, '');
    const hourAgo = new Date(Date.now() - 60 * 60_000);
    await utimes(lock, hourAgo, hourAgo);
    await startTrain(checkout, trainStore(checkout, [feeder(checkout, 12)]));
    expect(await checkout.pushed('train', WAIT_MS)).not.toBe('');
  });
});

/** Main has moved on origin, and `after_pull` is set to a command that outlasts the spec (#2261). */
describe('tf rebuilding itself after a pull of main', () => {
  /**
   * tf pulls main and runs `after_pull`, a build that can take minutes. It once held up every train meanwhile (#2261).
   * Here it is still running when the train is pushed.
   */
  test('The train is built while after_pull still runs', async () => {
    const checkout = await trainCheckout(repo, [12]);
    const { cwd } = checkout;
    const marks = await mkdtemp(path.join(tmpdir(), 'tf-after-pull-'));
    await appendFile(
      path.join(cwd, '.twilightfactory.toml'),
      `after_pull = "touch ${marks}/started; sleep 5; touch ${marks}/done"\n`,
    );
    await appendFile(
      path.join(cwd, '.git/config'),
      '[branch "main"]\n\tremote = origin\n\tmerge = refs/heads/main\n',
    );
    const main = pushCommit(cwd, checkout.main, 'refs/heads/main', 'new.txt');
    const moved = { ...checkout, main };
    await startTrain(moved, trainStore(moved, [feeder(moved, 12)]));
    await expect
      .poll(() => existsSync(`${marks}/started`), {
        timeout: WAIT_MS,
        interval: 10,
      })
      .toBe(true);
    expect(await checkout.pushed('train', WAIT_MS)).not.toBe('');
    expect(existsSync(`${marks}/done`)).toBe(false);
  });
});
