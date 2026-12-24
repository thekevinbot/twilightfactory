/**
 * tf pulls main into the checkout it runs from after each merge, and then runs the config's `after_pull`, its own build,
 * so it goes on with the code that just merged. When it can't, it says why, as it once ran old code in silence. The
 * store is seeded and origin is a bare repo on disk (#3396).
 */
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, test } from 'vitest';
import { seedStore } from '../../../utils/store.ts';
import { startTrain, trainStore, warmTrain } from '../../../utils/train.ts';
import { git, pushCommit, trainCheckout } from '../../../utils/train-git.ts';
import { closedPull, notices, trackMain } from '../../../utils/worktrees.ts';
import { until } from '../../../utils/until.ts';

const repo = 'acme/widgets';
warmTrain(repo);

const WAIT_MS = 800;
const PULL =
  /^notice: (?:pulled main|did not pull main|ran after_pull|after_pull failed)/;
const CONFIG = '.twilightfactory.toml';

// A checkout whose main tracks origin's, which is one commit ahead.
const behind = async (file = 'new.txt') => {
  const checkout = await trainCheckout(repo, []);
  const { cwd, main } = checkout;
  trackMain(checkout);
  const ahead = pushCommit(cwd, main, 'refs/heads/main', file);
  return { checkout: { ...checkout, main: ahead }, cwd, before: main, ahead };
};

type Behind = Awaited<ReturnType<typeof behind>>;

// What tf says of its pull, once it has said `count` things.
const said = async ({ checkout }: Behind, count = 1) => {
  const { output } = await startTrain(checkout, trainStore(checkout, []));
  await until(() => notices(output(), PULL).length >= count, WAIT_MS);
  return notices(output(), PULL);
};

/** Main gained a commit on origin. */
describe('Main moved on origin', () => {
  /**
   * The build runs on the new commit, not the old one. The config that asks for it is an uncommitted edit, which must
   * neither stop the pull nor be lost (#1742), and it has a key this tf doesn't know, which must not stop the build.
   */
  test('tf pulls it, keeps a local edit, and runs after_pull on the new commit', async () => {
    const world = await behind();
    const { cwd, ahead } = world;
    const config = path.join(cwd, CONFIG);
    appendFileSync(
      config,
      'after_pull = "git rev-parse HEAD > built"\nadded_later = true\n',
    );
    const edited = readFileSync(config, 'utf8');
    expect(await said(world, 2)).toEqual([
      `notice: pulled main to ${git(cwd, 'rev-parse', '--short', ahead)}`,
      'notice: ran after_pull: git rev-parse HEAD > built',
    ]);
    expect(git(cwd, 'rev-parse', 'main')).toBe(ahead);
    expect(readFileSync(path.join(cwd, 'built'), 'utf8').trim()).toBe(ahead);
    expect(readFileSync(config, 'utf8')).toBe(edited);
  });

  /**
   * Fetches that overlap can mark more than one head to merge, and `git pull` then refuses each time (#732). A second
   * branch to merge into main has every fetch do the same.
   */
  test('tf pulls it when a fetch marks several heads to merge', async () => {
    const world = await behind();
    const { cwd, before, ahead } = world;
    pushCommit(cwd, before, 'refs/heads/other', 'other.txt');
    git(cwd, 'config', '--add', 'branch.main.merge', 'refs/heads/other');
    expect(await said(world)).toEqual([
      `notice: pulled main to ${git(cwd, 'rev-parse', '--short', ahead)}`,
    ]);
    expect(git(cwd, 'rev-parse', 'main')).toBe(ahead);
  });

  /** Of a failed build's output tf shows the line with the error, else the last one, not the command echo above it (#829). */
  test.each([
    ['echo no compiler >&2; exit 3', 'no compiler'],
    [
      "echo '$ wireit' >&2; echo 'a.ts: error TS2304'; echo 'exit status 2' >&2; exit 2",
      'a.ts: error TS2304',
    ],
  ])(
    'When after_pull is `%s`, tf says it failed: %s',
    async (command, reason) => {
      const world = await behind();
      appendFileSync(
        path.join(world.cwd, CONFIG),
        `after_pull = "${command}"\n`,
      );
      expect(await said(world, 2)).toContain(
        `notice: after_pull failed: ${reason}`,
      );
    },
  );
});

/** Main gains a second commit while tf builds the first, and neither builds. */
describe('A second pull whose build fails the same way', () => {
  const ERROR = 'a.ts: error TS2304';
  const FAILED = `notice: after_pull failed: ${ERROR}`;
  let world: Behind;
  let output: () => string;
  beforeEach(async () => {
    world = await behind();
    const { checkout, cwd, ahead } = world;
    pushCommit(cwd, ahead, 'refs/heads/next', 'next.txt');
    appendFileSync(
      path.join(cwd, CONFIG),
      `after_pull = "git push -q origin origin/next:main; echo '${ERROR}'; exit 2"\n`,
    );
    ({ output } = await startTrain(checkout, trainStore(checkout, [])));
    if (!(await until(() => output().includes(FAILED), 30_000))) {
      throw new Error(`the first build did not fail:\n${output()}`);
    }
  }, 60_000);

  /**
   * The pane drops a failed build's error once tf pulls again, so tf has to say it again. It took the second for a
   * repeat of the first, and the pane showed no error over a broken build (#3396).
   */
  test('tf says so again', async () => {
    const { checkout, cwd } = world;
    await seedStore(cwd, closedPull(checkout, 44, 'merged'));
    await until(() => notices(output(), PULL).length >= 4, WAIT_MS);
    const pulled = (ref: string) =>
      `notice: pulled main to ${git(cwd, 'rev-parse', '--short', ref)}`;
    expect(notices(output(), PULL)).toEqual(
      [pulled(world.ahead), FAILED, pulled('origin/next'), FAILED].toSorted(),
    );
  });
});

/** The build of the main tf pulled failed. Then origin couldn't be reached for one pull, and now it can. */
describe('A failed build with a failed pull after it', () => {
  const FAILED = 'notice: after_pull failed: a.ts: error TS2304';
  let world: Behind;
  let output: () => string;
  const says = async (text: string) => {
    if (!(await until(() => output().includes(text), 30_000))) {
      throw new Error(`tf never said "${text}":\n${output()}`);
    }
  };
  beforeEach(async () => {
    world = await behind();
    const { checkout, cwd } = world;
    appendFileSync(
      path.join(cwd, CONFIG),
      'after_pull = "echo \'a.ts: error TS2304\'; exit 2"\n',
    );
    ({ output } = await startTrain(checkout, trainStore(checkout, [])));
    await says(FAILED);
    git(cwd, 'remote', 'add', 'gone', '/tmp/tf-no-such-repo');
    git(cwd, 'config', 'branch.main.remote', 'gone');
    await seedStore(cwd, closedPull(checkout, 44, 'merged'));
    // A pull that began on origin can fail first, for a reason of its own.
    await says("did not pull main: fatal: '/tmp/tf-no-such-repo'");
  }, 60_000);

  /**
   * The pane has room for one error. The failed pull's took the build's place, and the good pull then cleared it, over
   * a build that is still broken (#3396).
   */
  test('tf says the build failed again once a pull works', async () => {
    const { checkout, cwd } = world;
    const before = output().length;
    git(cwd, 'config', 'branch.main.remote', 'origin');
    await seedStore(cwd, closedPull(checkout, 45, 'merged-too'));
    const since = () => output().slice(before).split('\n');
    await until(() => since().includes(FAILED), WAIT_MS);
    expect(since().filter(line => PULL.test(line))).toEqual([
      'notice: pulled main: already up to date',
      FAILED,
    ]);
  });
});

/** tf leaves the checkout as it is. */
describe('A main tf cannot pull', () => {
  /** The new commit changes the file edited here. Pulling it would lose the edit (#1742). */
  test('tf keeps a local edit to a file the new commit changes, and gives git’s reason', async () => {
    const world = await behind(CONFIG);
    const config = path.join(world.cwd, CONFIG);
    writeFileSync(config, 'merge = "train"\n# mine\n');
    expect(await said(world)).toEqual([
      'notice: did not pull main: error: Your local changes to the following files would be overwritten by merge:',
    ]);
    expect(git(world.cwd, 'rev-parse', 'main')).toBe(world.before);
    expect(readFileSync(config, 'utf8')).toContain('# mine');
  });

  /** Someone switched branches by hand, so tf moves neither theirs nor main. */
  test('tf says the checkout is on another branch', async () => {
    const world = await behind();
    git(world.cwd, 'checkout', '-q', '-b', 'elsewhere');
    expect(await said(world)).toEqual([
      'notice: did not pull main: the checkout is on elsewhere',
    ]);
    expect(git(world.cwd, 'rev-parse', 'main', 'elsewhere')).toBe(
      `${world.before}\n${world.before}`,
    );
  });

  /** tf has pulled main once, and then main loses its upstream. */
  describe('once main lost its upstream', () => {
    let world: Behind;
    let output: () => string;
    beforeEach(async () => {
      world = await behind();
      const { checkout, cwd } = world;
      ({ output } = await startTrain(checkout, trainStore(checkout, [])));
      await until(() => notices(output(), PULL).length > 0, 30_000);
      git(cwd, 'config', '--unset', 'branch.main.merge');
    }, 60_000);

    /** With no upstream main never moves again, and nothing else would say why. A merge has tf look. */
    test('tf says main tracks no branch', async () => {
      const { checkout, cwd } = world;
      await seedStore(cwd, closedPull(checkout, 44, 'merged'));
      const told = () =>
        notices(output(), PULL).includes(
          'notice: did not pull main: There is no tracking information for main',
        );
      expect(await until(told, WAIT_MS)).toBe(true);
    });
  });

  /** An origin that can't be reached leaves the checkout old, so git's error has to show. */
  test('tf gives git’s reason when the fetch fails', async () => {
    const world = await behind();
    git(world.cwd, 'remote', 'add', 'gone', '/tmp/tf-no-such-repo');
    git(world.cwd, 'config', 'branch.main.remote', 'gone');
    expect(await said(world)).toEqual([
      "notice: did not pull main: fatal: '/tmp/tf-no-such-repo' does not appear to be a git repository",
    ]);
  });
});
