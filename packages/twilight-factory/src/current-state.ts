import { setTimeout as sleep } from 'node:timers/promises';
import * as gh from 'twilight-gh';
import { systemState } from 'twilight-system-machine';
import { commitStatuses } from './commit-statuses.js';
import { type MainType, type MainValues, mainStore } from './main-store.js';
import { systemImplementor } from './implementors/system.js';
import { decided } from './machine-states.js';
import { appConfigFile } from './token.js';

// One tick of the system machine: reads its inputs from the sync's copy of GitHub, decides, and runs the implementor's action (packages/state-machines/system/README.md).
type GitHub = ReturnType<typeof gh.client>;

export interface MainState {
  state: string;
  running?: gh.Kind;
  // A run in progress: when it started, and the last green run's duration in seconds, for the status row's progress.
  started?: string;
  typical?: number;
  fixing?: number[];
  lastRun?: number;
  // The last run failed and no fix's own run vouches for main's head.
  failing?: true;
  progress?: gh.TestsProgress;
  // GitHub refused tf's last dispatch of tests on main's head (#1343).
  dispatchFailed?: true;
}

// What the row flags beside the state: a dispatch GitHub refused (#1343).
const warningsFor = async (first: Input, state: string, head: string) => {
  const refused = state === 'GO' && head !== '' && (await first('main.dispatch_failed'));
  return refused ? { dispatchFailed: true as const } : {};
};

export type Input = <K extends MainType>(type: K) => Promise<MainValues[K]>;

// GitHub lists a dispatched run seconds later; past this the GO gives up waiting and the tf/tests mark guards the head.
// Specs whose GitHub never lists it set it short (#3680).
const listedWait = () => Number(process.env.TF_LISTED_WAIT_MS) || 30_000;

const inputWait = () => Number(process.env.TF_INPUT_WAIT_MS) || 60_000;

// A burst of file writes from one sync cycle reruns main once.
const SETTLE_MS = 50;

// Main's inputs, read from the sync's copy of GitHub (#3396). A tick waits only for the sync's first full read; then each
// input is a query, and a change to what a tick read reruns main. Writes still go to GitHub through `github`.
export const mainInputs = (shared: GitHub, repo: string, changed: () => void, cwd: string) => {
  const github = gh.urgentClient(shared);
  const store = mainStore(cwd);
  const statuses = commitStatuses(cwd);
  let stopped = false;
  const live = () => !stopped;
  let waiting: (() => void)[] = [];
  const wake = () => {
    const woken = waiting;
    waiting = [];
    for (const resolve of woken) {
      resolve();
    }
  };
  const news = () =>
    new Promise<void>(resolve => {
      waiting.push(resolve);
    });
  // Until `ready` holds, a row changes, or the input wait passes.
  const until = async (ready: () => Promise<boolean>, ms = inputWait()) => {
    const deadline = Date.now() + ms;
    while (live() && Date.now() < deadline) {
      if (await ready()) {
        return true;
      }
      await Promise.race([news(), sleep(deadline - Date.now(), undefined, { ref: false })]);
    }
    return false;
  };
  const read = new Set<MainType>();
  const snapshot = async () => JSON.stringify(await Promise.all([...read].sort().map(type => store.read(type))));
  let last: string | undefined;
  let settling: NodeJS.Timeout | undefined;
  const off = store.changes(() => {
    wake();
    clearTimeout(settling);
    settling = setTimeout(() => {
      void snapshot().then(
        now => {
          if (last !== undefined && now !== last) {
            changed();
          }
          last = now;
        },
        () => undefined,
      );
    }, SETTLE_MS);
  });
  const first: Input = async type => {
    read.add(type);
    if (!(await until(store.synced))) {
      throw new Error(`no read of GitHub for ${type} in ${inputWait() / 1000}s`);
    }
    const value = await store.read(type);
    last ??= await snapshot();
    return value;
  };
  // Until main's run input names a run other than `before`, or `ms` pass.
  const runListed = async (before: number | undefined, ms: number) => {
    await until(async () => (await store.read('main.run'))?.id !== before, ms);
  };
  // With `sha`, GitHub must have listed that commit's statuses: a GO that can't see its earlier mark must not dispatch.
  const statusesStored = async (sha?: string) => {
    if (sha !== undefined && !(await until(() => store.listedStatuses(sha)))) {
      throw new Error(`could not read the statuses of ${sha.slice(0, 7)}`);
    }
    await statuses.settled();
  };
  return {
    github,
    runListed,
    repo,
    first,
    statuses,
    statusesStored,
    stop: async () => {
      stopped = true;
      clearTimeout(settling);
      off();
      wake();
    },
  };
};

export type MainInputs = ReturnType<typeof mainInputs>;

// Main's last completed tests run failed (#1935). tf files no red issue since #1809.
// Under trains tf runs no tests on main (#1924), so its last run is stale and main counts as passing (#1956).
export const mainFailing = async (first: Input, train = false) => {
  if (train) {
    return false;
  }
  const run = await first('main.completed_run');
  return run !== null && run.conclusion !== 'success';
};

// The newest completed run when it failed, which a fixer works from: while a run is in progress, the one before it (#2464).
const failedRun = async (first: Input, run: gh.Run | null, inProgress: boolean) => {
  const completed = inProgress ? await first('main.completed_run') : run;
  return completed !== null && gh.isRed(completed) ? completed : null;
};

const readMain = async (first: Input) => {
  // Asked with main.run so both pick from one listing of the runs, which takes GitHub about 2s (#1223).
  const greenRun = first('main.green_run');
  greenRun.catch(() => undefined);
  const run = await first('main.run');
  // Only what the machine reaches: a run in progress decides alone, and only a failed run with new commits asks whether
  // the latest fix passed. A failed run reads the red issues, as a fixer waits for an open one (#2464). With no run, the
  // head marks the first dispatch (#1326).
  const inProgress = run !== null && run.status !== 'completed';
  const red = run !== null && !inProgress && run.conclusion !== 'success';
  const failed = await failedRun(first, run, inProgress);
  const [head, fixing, green, filed] = await Promise.all([
    inProgress ? '' : first('main.head'),
    red || failed ? first('main.red_issues') : [],
    inProgress ? greenRun : null,
    failed ? first('main.fixer_filed') : false,
  ]);
  const fixPassed = red && head !== run.headSha ? await first('main.fix_passed') : false;
  const input = { lastRun: run, head, fixPassed, failed, fixing: fixing.length > 0, filed };
  const state = systemState(input);
  return { run, inProgress, red, failed, head, fixing, green, fixPassed, state, input };
};

const decide = async (first: Input) => {
  const { run, inProgress, red, failed, head, fixing, green, fixPassed, state, input } = await readMain(first);
  const flags = await warningsFor(first, state, head);
  // Filing a fixer leaves main as it was, so the row draws it as STOP.
  const drawn = state === 'FIX' ? 'STOP' : state;
  const shown: MainState =
    run !== null && inProgress
      ? { state: drawn, running: gh.runKind(run), started: run.startedAt, typical: (green && gh.duration(green)) ?? undefined, ...flags }
      : { state: drawn, fixing, lastRun: run?.id, ...(red && !fixPassed ? { failing: true as const } : {}), ...flags };
  return { state, run, fixing, shown, head, failed, input };
};

// With the loop's own main inputs, main's state reads what its main machine heard, so a screen's read lists nothing (#1390).
// Only the loop reads the store (#1474), so a read with no loop's inputs has no state to show.
export const readState = async (main?: Input): Promise<MainState & { run: gh.Run | null }> => {
  if (!main) {
    throw new Error('no loop to read main from');
  }
  const { shown, run } = await decide(main);
  return { ...shown, run };
};

export const currentState = async (
  token: string,
  inputs: MainInputs,
  skipped?: (reason: string) => void,
  drawn?: (state: MainState & { run: gh.Run | null }) => void,
  cwd = process.cwd(),
): Promise<MainState & { run: gh.Run | null }> => {
  const { github, repo, statuses, first: readInput } = inputs;
  // Read on every refresh so a broken app config shows in the status rather than falling back to the user.
  const app = await gh.readAppConfig(appConfigFile());
  const { state, run, shown, head, failed, input } = await decide(inputs.first);
  decided('system', 'main', state, input);
  // The screen shows the state before the GO waits for its run, or it reads `checking` for that wait.
  const listed = () => {
    drawn?.({ ...shown, run });
    return inputs.runListed(run?.id, listedWait());
  };
  if (state !== 'STOP') {
    await inputs.statusesStored(state === 'GO' && head !== '' ? head : undefined);
  }
  await systemImplementor({
    cwd,
    github,
    dispatcher: gh.dispatchClient(token, app),
    repo,
    head,
    lastRun: run,
    failed,
    skipped,
    listed,
    statuses,
    openFixers: () => readInput('main.red_issues'),
  })[state]();
  return { ...shown, run };
};
