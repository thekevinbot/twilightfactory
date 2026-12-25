/**
 * tf rebuilds itself after each merge, and a loop goes on running the code it started with. So it ends once the build
 * on disk is new, and the mod starts it again on that one (#597). Each test runs a copy of tf's build.
 */
import { appendFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, test } from 'vitest';
import { busyStore } from '../../../utils/busy-store.ts';
import { idleGitHub } from '../../../utils/github.ts';
import { runLoop } from '../../../utils/loop.ts';
import { seedStore } from '../../../utils/store.ts';
import { tfBuild } from '../../../utils/tf-build.ts';
import { trainStore, trainTicks } from '../../../utils/train.ts';
import { pushCommit, trainCheckout } from '../../../utils/train-git.ts';
import { whenDone } from '../../../utils/when-done.ts';
import { polled } from '../../../utils/until.ts';
import { trackMain } from '../../../utils/worktrees.ts';

const repo = 'acme/widgets';
const EXIT = 'tf: exiting: its code changed';

type Checkout = Awaited<ReturnType<typeof trainCheckout>>;

const making: (() => Promise<void>)[] = [];

// What `make` makes before the first test. All of this file's are made side by side, as each waits seconds for tf to
// notice its build.
const world = <T>(make: () => Promise<T>) => {
  let made: { value: T } | undefined;
  making.push(async () => {
    made = { value: await make() };
  });
  return () => {
    if (!made) {
      throw new Error('read before its hook made it');
    }
    return made.value;
  };
};

beforeAll(async () => {
  await Promise.all(making.map(make => make()));
}, 60_000);

// The loop of the build `cli` in `checkout`, with nothing to do.
const started = async (checkout: Checkout, cli: string) => {
  const github = await idleGitHub(repo, checkout.main);
  await seedStore(checkout.cwd, trainStore(checkout, []));
  const loop = await runLoop(checkout.cwd, github.env, { cli });
  whenDone(async () => {
    loop.stop();
    await github.stop();
  });
  return loop;
};

// How `loop` ends, given time to notice new code.
const ending = async (loop: Awaited<ReturnType<typeof started>>) => {
  const late = setTimeout(loop.stop, 30_000);
  const code = await loop.exited;
  clearTimeout(late);
  return { code, lines: loop.output().split('\n') };
};

/** The code tf runs is spread over packages of this repository, and a merge may rebuild only one of them (#464). */
describe('A build that changes one package', () => {
  const packages = [
    'twilight-agent-machine',
    'twilight-gh',
    'twilight-issue-machine',
    'twilight-pull-request-machine',
    'twilight-scheduled-machine',
    'twilight-state-machine',
    'twilight-system-machine',
    'twilight-train-machine',
  ];
  const rebuilt = packages.map(name => ({
    name,
    ended: world(async () => {
      const build = tfBuild();
      const loop = await started(await trainCheckout(repo, []), build.cli);
      await trainTicks(loop.output, 1, 30_000);
      appendFileSync(build.file('index.js', name), '\n// rebuilt\n');
      return ending(loop);
    }),
  }));

  /** It ends with 0, which the mod takes as new code, and says so. */
  test.each(rebuilt)('tf ends once $name is rebuilt', ({ ended }) => {
    expect(ended().code).toBe(0);
    expect(ended().lines).toContain(EXIT);
  });
});

/** A merge lands while tf is loading its code, so some of what it runs may be from before the build, and some from after. */
describe('A build that lands while tf starts', () => {
  const ended = world(async () => {
    const build = tfBuild();
    build.rebuild(
      `if (process.argv[2] === 'run') { (await import('node:fs')).appendFileSync(${JSON.stringify(build.file('core.js'))}, '\\n// rebuilt'); }`,
    );
    return ending(await started(await trainCheckout(repo, []), build.cli));
  });

  /** tf took the new build for the one it was running, and stayed on the old code until the next merge (#3396). */
  test('tf ends as it does for any new build', () => {
    expect(ended().code).toBe(0);
    expect(ended().lines).toContain(EXIT);
  });
});

/** A merge lands while tf reads its own files to know its build by, so what it reads is newer than the dates it saw. */
describe('A build that lands while tf reads which build it is', () => {
  const ended = world(async () => {
    const build = tfBuild();
    const last = build.file('rebuilt.js');
    writeFileSync(last, '');
    build.rebuild(
      `if (process.argv[2] === 'run') {
        const { default: fs } = await import('node:fs');
        const read = fs.readFileSync;
        fs.readFileSync = (file, ...rest) => {
          if (file === ${JSON.stringify(last)} && fs.statSync(file).size === 0) { fs.writeFileSync(file, '// rebuilt'); }
          return read(file, ...rest);
        };
        (await import('node:module')).syncBuiltinESMExports();
      }`,
    );
    return ending(await started(await trainCheckout(repo, []), build.cli));
  });

  /** tf took the new build for the one it was running, and stayed on the old code until the next merge (#3396). */
  test('tf ends as it does for any new build', () => {
    expect(ended().code).toBe(0);
    expect(ended().lines).toContain(EXIT);
  });
});

/** The sync writes what it reads from GitHub while tf restarts, so tf is always reading some of it as it ends. */
describe('A build that lands while the store changes', () => {
  const ended = world(async () => {
    const build = tfBuild();
    const checkout = await trainCheckout(repo, []);
    const loop = await started(checkout, build.cli);
    await trainTicks(loop.output, 1, 30_000);
    const rest = busyStore(checkout.cwd);
    build.rebuild('');
    await polled(
      () => loop.output().split('\n'),
      printed => printed.includes(EXIT),
      30_000,
    );
    rest();
    return ending(loop);
  });

  /** It said it was ending and then hung for good, so no new loop started and the pane waited on it (#3396). */
  test('tf ends as it does for any new build', () => {
    expect(ended().lines).toContain(EXIT);
    expect(ended().code).toBe(0);
  });
});

/** Main moved, and `after_pull` writes one file, holds still for longer than tf takes to notice, then writes another. */
describe('A build still running', () => {
  const ended = world(async () => {
    const copy = tfBuild();
    const checkout = await trainCheckout(repo, []);
    const build = `echo '// half' >> ${copy.file('status-row.js')}; sleep 5; echo '// rest' >> ${copy.file('core.js')}`;
    appendFileSync(
      path.join(checkout.cwd, '.twilightfactory.toml'),
      `after_pull = "${build}"\n`,
    );
    trackMain(checkout);
    pushCommit(checkout.cwd, checkout.main, 'refs/heads/main', 'new.txt');
    return { ...(await ending(await started(checkout, copy.cli))), build };
  });

  /** Ending in the middle of a build once killed it, and left code that the next loop crashed on each time (#1174). */
  test('tf ends only after the build has', () => {
    const { code, lines, build } = ended();
    expect(code).toBe(0);
    expect(lines.slice(0, lines.indexOf(EXIT))).toContain(
      `notice: ran after_pull: ${build}`,
    );
  });
});
