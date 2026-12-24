/** When tf starts tests on main, read from the sync's copy of GitHub, and the writes it makes to start them (#2463, #3396). */
import { describe, expect, test } from 'vitest';
import type { idleGitHub } from '../../../utils/github.ts';
import { tfStatus } from '../../../utils/loop.ts';
import { mainRun } from '../../../utils/store.ts';
import { warmLoop } from '../../../utils/warm-loop.ts';
import { until as eventually, settledAfter } from '../../../utils/until.ts';

const repo = 'acme/widgets';
// Main's state, which tf prints on its first look with a synced store.
const MAIN_SAID = /^main: /m;
const OLDER = 'a'.repeat(40);

// The head's statuses as the sync lists them; `marks` are tf/tests marks made at those times.
const statuses = (head: string, ...marks: string[]) => ({
  [`statuses/${head}.json`]: {
    sha: head,
    statuses: marks.map((createdAt, id) => ({
      id,
      context: 'tf/tests',
      state: 'pending',
      createdAt,
    })),
  },
});

type Running = ReturnType<ReturnType<typeof warmLoop>>;

// The warm loop `tf` once its store holds `files` beside main's head, with GitHub answering only its writes.
const seeded = async (
  { cwd, sha, github, env, output, seed }: Running,
  files: (head: string) => Record<string, unknown>,
) => {
  await seed(files(sha));
  const writes = async () =>
    (await github.writes()).map(write =>
      write.replace(/^(?<method>\w+) https?:\/\/[^/]+/, '$<method> '),
    );
  const until = async (done: (seen: string[]) => boolean, ms = 850) => {
    await eventually(async () => done(await writes()), ms);
    return writes();
  };
  return {
    sha,
    github,
    until,
    writes,
    output,
    status: () => tfStatus(cwd, env),
  };
};

const DISPATCH = `POST /repos/${repo}/actions/workflows/tests.yml/dispatches`;
const mark = (head: string) => `POST /repos/${repo}/statuses/${head}`;
const dispatched = (seen: string[]) => seen.includes(DISPATCH);

/** tf dispatches tests.yml on main when main's head has no run, and marks the head so it knows it did (#1486). */
describe('A head with no run', () => {
  const tf = warmLoop(repo);

  /** A repository whose main has never run its tests. */
  test('tf dispatches the first tests run on a repo whose main has none, and marks the head', async () => {
    const { sha, until } = await seeded(tf(), head => statuses(head));
    expect(await until(seen => seen.includes(mark(sha)))).toEqual([
      DISPATCH,
      mark(sha),
    ]);
  });

  /** Main moved past the commit its last run tested, so its new head is due. */
  test('tf dispatches tests on a head newer than the last run on main', async () => {
    const { until } = await seeded(tf(), head => ({
      'runs/9.json': mainRun(9, OLDER),
      ...statuses(head),
    }));
    expect(dispatched(await until(dispatched))).toBe(true);
  });

  /** A cancelled run is not a verdict on the head, so tf runs its tests again. */
  test('tf dispatches tests again when the last run on the head was cancelled', async () => {
    const { until } = await seeded(tf(), head => ({
      'runs/9.json': mainRun(9, head, { conclusion: 'cancelled' }),
      ...statuses(head),
    }));
    expect(dispatched(await until(dispatched))).toBe(true);
  });
});

/** Main runs one tests run at a time, with its newest head next (#2463). */
describe('One run at a time', () => {
  const tf = warmLoop(repo);

  /** A run on an older commit is still in progress, so the newer head waits for it. */
  test('tf starts no run beside one in progress on main', async () => {
    const { output, status, writes } = await seeded(tf(), head => ({
      'runs/9.json': mainRun(9, OLDER, {
        status: 'in_progress',
        conclusion: null,
      }),
      ...statuses(head),
    }));
    expect(await status()).toContain('plain run in progress');
    expect(await settledAfter(output, MAIN_SAID, 500)).toBe(true);
    expect(await writes()).toEqual([]);
  });

  /** The run in progress ends, and the newer head's run starts at once, not at tf's next look a minute later (#448). */
  test('tf starts the next run as soon as the one in progress ends', async () => {
    const { seed } = tf();
    const { until, output, writes } = await seeded(tf(), head => ({
      'runs/9.json': mainRun(9, OLDER, {
        status: 'in_progress',
        conclusion: null,
      }),
      ...statuses(head),
    }));
    expect(await settledAfter(output, MAIN_SAID, 400)).toBe(true);
    expect(await writes()).toEqual([]);
    await seed({ 'runs/9.json': mainRun(9, OLDER) });
    expect(dispatched(await until(dispatched, 500))).toBe(true);
  });

  /** A tf/tests mark made moments ago means a dispatch is on its way to GitHub's run list (#1486). */
  test('A fresh tf does not dispatch tests on a head that already carries a recent tf/tests status', async () => {
    const { output, writes } = await seeded(tf(), head =>
      statuses(head, new Date().toISOString()),
    );
    expect(await settledAfter(output, MAIN_SAID)).toBe(true);
    expect(await writes()).toEqual([]);
  });

  /** The skipped GO prints why, so a loop that does not dispatch doesn't look stuck (#1486). */
  test('A GO that does not dispatch prints why', async () => {
    const { output, until } = await seeded(tf(), head =>
      statuses(head, new Date().toISOString()),
    );
    await until(() => output().includes('GO did not dispatch'), 600);
    expect(output()).toMatch(
      /^tf: main: GO did not dispatch: tests\.yml was dispatched on [0-9a-f]+ at .+$/m,
    );
  });

  /** A mark from long ago with no run after it means the dispatch was lost, so tf tries again. */
  test("tf dispatches again when the head's tf/tests status is old and no run came of it", async () => {
    const { until } = await seeded(tf(), head =>
      statuses(head, '2026-01-01T00:00:00Z'),
    );
    expect(dispatched(await until(dispatched))).toBe(true);
  });
});

/** A dispatch GitHub refuses shows on the head as an error mark (#1343). */
describe('A refused dispatch', () => {
  const tf = warmLoop(repo, { refuseDispatch: true });

  /** tf marks the head's tf/tests status as an error, so the refusal is seen. */
  test("When GitHub refuses tf's dispatch of tests on main, tf marks the head's tf/tests status as an error", async () => {
    const { sha, github, until } = await seeded(tf(), head => statuses(head));
    await until(seen => seen.includes(mark(sha)));
    const states = (await github.requests())
      .filter(({ absoluteUrl }) => absoluteUrl.endsWith(`/statuses/${sha}`))
      .map(({ body }) => JSON.parse(body).state);
    expect(states).toEqual(['error']);
  });
});

/** Who tf acts as when it starts runs: a configured GitHub App, or the user's token (#101, #1570). */
describe('The dispatcher', () => {
  const dispatches = async (github: Awaited<ReturnType<typeof idleGitHub>>) =>
    (await github.requests())
      .filter(
        ({ method, absoluteUrl }) =>
          method === 'POST' && absoluteUrl.endsWith('/tests.yml/dispatches'),
      )
      .map(({ headers }) => headers.Authorization);

  /** A configured app whose dispatches GitHub accepts (#101). */
  describe('with an app GitHub allows', () => {
    const tf = warmLoop(repo, { app: 'allowed' });

    /** The dispatch carries the app's installation token, so runs show the app as their actor. */
    test('It starts runs as the GitHub App when one is configured', async () => {
      const { github, until } = await seeded(tf(), head => statuses(head));
      await until(dispatched);
      expect(await dispatches(github)).toEqual([`token ${github.appToken}`]);
    });
  });

  /** No app configured, as in a new checkout (#1570). */
  describe('with no app', () => {
    const tf = warmLoop(repo);

    /** With no app config, the dispatch uses the user's token, so tf works out of the box. */
    test('It starts runs with the user token when no app is configured', async () => {
      const { github, until } = await seeded(tf(), head => statuses(head));
      await until(dispatched);
      expect(await dispatches(github)).toEqual([`token ${github.token}`]);
    });
  });

  /** A configured app whose dispatches GitHub refuses (#1570). */
  describe('with an app GitHub denies', () => {
    const tf = warmLoop(repo, { app: 'denied' });

    /** GitHub denies the app's dispatch, and the same dispatch follows with the user's token, so main's run still starts. */
    test("It starts the run with the user token when GitHub denies the app's dispatch", async () => {
      const { github, until } = await seeded(tf(), head => statuses(head));
      await until(
        seen => seen.filter(write => write === DISPATCH).length === 2,
      );
      expect(await dispatches(github)).toEqual([
        `token ${github.appToken}`,
        `token ${github.token}`,
      ]);
    });
  });
});

/** What tf sends when it starts a run, and where (#1118, #1486). */
describe('The dispatch', () => {
  const tf = warmLoop(repo);

  /** A plain run of tests.yml on main, sent only to the repository tf runs in, which was once hard-coded (#1118). */
  test('It dispatches a plain tests run on main of the repository it runs in, and names no other', async () => {
    const { github, until } = await seeded(tf(), head => statuses(head));
    await until(dispatched);
    const requests = await github.requests();
    const dispatch = requests.find(({ absoluteUrl }) =>
      absoluteUrl.endsWith('/tests.yml/dispatches'),
    );
    expect(JSON.parse(dispatch?.body ?? '')).toEqual({
      ref: 'main',
      inputs: { kind: 'plain' },
    });
    expect(
      requests.filter(
        ({ absoluteUrl }) =>
          absoluteUrl.includes('/repos/') &&
          !absoluteUrl.includes(`/repos/${repo}/`),
      ),
    ).toEqual([]);
  });

  /** tf decides from the sync's copy alone. It once listed main's runs and read its head on every look (#1390, #1469). */
  test('It dispatches without reading anything from GitHub', async () => {
    const { github, until } = await seeded(tf(), head => statuses(head));
    await until(dispatched);
    expect(
      (await github.requests()).filter(
        ({ method, absoluteUrl }) =>
          method === 'GET' || absoluteUrl.endsWith('/graphql'),
      ),
    ).toEqual([]);
  });

  /** The loop runs with no screen and prints `main: GO` for the journal (#542). */
  test('It prints main: GO for the journal when it dispatches', async () => {
    const { output, until } = await seeded(tf(), head => statuses(head));
    await until(dispatched);
    await until(() => /^main: GO$/m.test(output()), 500);
    expect(output()).toMatch(/^main: GO$/m);
  });

  /** A fix merged since main's last failed run, so tf runs the tests again to see if it worked (#185). */
  test('It reruns tests once a fix has merged past the failed run', async () => {
    const { until } = await seeded(tf(), head => ({
      'runs/9.json': mainRun(9, OLDER, { conclusion: 'failure' }),
      ...statuses(head),
    }));
    expect(dispatched(await until(dispatched))).toBe(true);
  });
});

/** The sync has not yet listed the run tf just started, and the loop looks at main again meanwhile. */
describe('A run GitHub has not listed yet', () => {
  const tf = warmLoop(repo, {
    env: { TF_REFRESH_MS: '50', TF_LISTED_WAIT_MS: '50' },
  });

  /** A second dispatch would test the same commit twice (#1887). */
  test('tf starts no second one when it looks at main again', async () => {
    const { output, until } = await seeded(tf(), head => statuses(head));
    expect(dispatched(await until(dispatched))).toBe(true);
    const looks = () => output().match(/^tick: main /gm)?.length ?? 0;
    const before = looks();
    await eventually(() => looks() >= before + 3, 500);
    expect(looks()).toBeGreaterThanOrEqual(before + 3);
    expect(
      (await until(() => true)).filter(write => write === DISPATCH),
    ).toEqual([DISPATCH]);
  });
});
