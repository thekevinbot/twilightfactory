import * as gh from 'twilight-gh';
import { agentIssues, branchIssue } from './agent-worktree.js';
import { originHeads } from './commit-git.js';
import type { Input } from './current-state.js';
import { laneAgent, type SystemAgent } from './system-agent.js';
import { fixTrainState } from './fix-train.js';
import { fixTrainInput } from './fix-train-input.js';
import { type TrainBreaks, trainBreaks } from './train-breaks.js';
import { storedOpenIssues, storedPulls } from './system-store.js';
import { mainState, type SystemMain } from './system-main.js';
import { leftOutHeads } from './train.js';
import { laneLineage, leftOutReasons, type SystemLineage } from './system-lineage.js';
import { trainRows, trainRunRows } from './train-lineage.js';
import { isFeeder, isTrain, MAIN, membersOf, TRAIN_BRANCH } from './train-refs.js';
import { regularTrainPulls } from './train-suspects.js';
import { type Counts, type LaneRead, type SystemMachine, systemCounts, systemMachines, trainRead } from './system-machines.js';
import { trainAsked } from './train-ask.js';
import { runActivity } from './system-run-activity.js';
import { departure, placeInLine, type SystemDeparture, type SystemPlace } from './system-waits.js';
import { pullSize, type SystemPullSize } from './system-pull-size.js';

// The review site's system tab (#1926): each open train pull request as a lane of its riders, and every other open
// pull request apart with why. Pull requests and issues come from tf's local store (#3390), runs from the loop's held
// client, and git's refs as the train tick last fetched them.

const STATES = { none: 'not started', running: 'testing', passed: 'passed', failed: 'failed', cancelled: 'cancelled' } as const;

export interface SystemCell {
  number: number;
  title: string;
  url: string;
  // Its branch and the one it goes into, and how big it is, for its card (#3381).
  branch: string;
  base: string;
  size?: SystemPullSize;
  issue?: { number: number; url: string };
  culprit?: true;
  reason?: string;
  // When the next train leaves, for one waiting for it (#2944).
  departs?: SystemDeparture;
}

// An issue tf's agent works on with no pull request yet (#2568).
export interface SystemIssue {
  number: number;
  title: string;
  url: string;
}

export interface SystemLane {
  branch: string;
  number: number;
  // Its head commit, so a split of an earlier batch on the same pull request doesn't nest in it (#3509).
  head: string;
  url: string;
  state: (typeof STATES)[keyof typeof STATES];
  // What a running run is doing now, with how long since it started (#2574).
  doing?: string;
  // Each spec a running run has failed so far, with its first message line (#2725).
  failures?: { name: string; message: string }[];
  // Its running job on GitHub Actions, else its run (#2724).
  runUrl?: string;
  // When a running run should end, by how long recent green train runs took (#2725, #2952).
  due?: SystemDeparture;
  riders: SystemCell[];
  agent?: SystemAgent;
  lineage?: SystemLineage;
  // Its place among the trains waiting for a runner, oldest run first (#3256).
  place?: SystemPlace;
}

// For the "Start a train now" button: whether Kevin's ask waits for a train, and whether the runners hold it (#2732).
export interface SystemNextTrain {
  asked: boolean;
  runnersFull: boolean;
}

// A split whose pull requests have all moved on is about to close (#2867).
const closingSplit = (open: gh.OpenPull, members: number[]) => members.length === 0 && open.head !== TRAIN_BRANCH;

// An issue's agent works while tf's worktree issue-<N> exists; once a pull request names the issue, its circle shows it.
const workingIssues = (paired: Set<number>, { agents, open }: { agents: { issue: number }[]; open: SystemIssue[] }): SystemIssue[] => {
  const worked = new Set(agents.map(({ issue }) => issue));
  return open
    .filter(({ number }) => worked.has(number) && !paired.has(number))
    .map(({ number, title, url }) => ({ number, title, url }))
    .toSorted((a, b) => a.number - b.number);
};

const WAITING = 'waiting for the next train';

// Why an open pull request rides no train.
const queueReason = (pull: gh.OpenPull, conflicted: boolean, leftOut: Map<string, string>, regular: Set<number>) => {
  if (pull.draft) {
    return 'a draft';
  }
  if (pull.base !== 'main') {
    return `into ${pull.base}`;
  }
  if (conflicted) {
    return 'conflicts with main';
  }
  const left = leftOut.get(pull.headSha);
  if (left) {
    return left;
  }
  if (!regular.has(pull.number)) {
    return 'held off the train';
  }
  return WAITING;
};

// The regular train first, then the others by pull request.
const laneOrder = ({ head, number }: gh.OpenPull) => (head === TRAIN_BRANCH ? -1 : number);

export const systemView = async (
  cwd: string,
  main?: Input,
  trainRun: (runId: number) => gh.TrainRun | undefined = () => undefined,
  issueStates: () => Promise<string[]> = async () => [],
): Promise<{
  lanes: SystemLane[];
  apart: SystemCell[];
  working: SystemIssue[];
  nextTrain: SystemNextTrain;
  main?: SystemMain;
  machines: SystemMachine[];
  counts: Counts;
  breaks?: TrainBreaks;
}> => {
  const health = mainState(main);
  const issues = (async () => {
    const agents = await agentIssues(cwd);
    return { agents, open: agents.length > 0 ? await storedOpenIssues(cwd) : [] };
  })().catch(() => ({ agents: [], open: [] }));
  const breaks = trainBreaks(cwd).catch(() => undefined);
  const { listed, details } = await storedPulls(cwd);
  const pulls = listed.toSorted((a, b) => a.number - b.number);
  // Every read below names commits, so git answers each once however often the view is built (#3396).
  const heads = await originHeads(cwd);
  const baseOf = (base: string) => heads.get(base) ?? `refs/remotes/origin/${base}`;
  const mainHead = heads.get('main') ?? MAIN;
  const sizes = new Map(
    await Promise.all(pulls.filter(pull => !isTrain(pull)).map(async pull => [pull.number, await pullSize(cwd, baseOf(pull.base), pull.headSha)] as const)),
  );
  // Its issue by tf's issue-<N> branch (#701), else the first one it closes (#2213).
  const issueOf = (pull: gh.OpenPull) => {
    const number = branchIssue(pull.head) ?? details.get(pull.number)?.closes[0];
    return number ? { issue: { number, url: pull.url.replace(/\/pull\/\d+$/, `/issues/${number}`) } } : {};
  };
  const cell = (pull: gh.OpenPull, more: Pick<SystemCell, 'culprit' | 'reason' | 'departs'> = {}): SystemCell => ({
    number: pull.number,
    title: details.get(pull.number)?.title ?? '',
    url: pull.url,
    branch: pull.head,
    base: pull.base,
    ...(sizes.get(pull.number) ? { size: sizes.get(pull.number) } : {}),
    ...issueOf(pull),
    ...more,
  });
  const feeders = pulls.filter(isFeeder);
  const trains = pulls.filter(isTrain).toSorted((a, b) => laneOrder(a) - laneOrder(b));
  const rows = await trainRows(cwd).catch(() => []);
  const syncedRuns = await trainRunRows(cwd).catch(() => []);
  const laneOf = async (pull: gh.OpenPull) => {
    const head = heads.get(pull.head);
    const members = head ? await membersOf(cwd, head, feeders, mainHead) : [];
    if (closingSplit(pull, members)) {
      return;
    }
    const { input, run: found } = await fixTrainInput(cwd, head ?? `refs/remotes/origin/${pull.head}`, members, pull.headSha, undefined, false, mainHead).catch(
      () => ({
        input: { pulls: members, current: true, run: 'none' as const, answered: false },
        run: null,
      }),
    );
    const { run } = input;
    const culprit = members.length === 1 && fixTrainState(input) === 'CULPRIT';
    const agent = await laneAgent(run === 'failed', cwd, members, feeders);
    const lane: SystemLane = {
      branch: pull.head,
      number: pull.number,
      head: pull.headSha,
      url: pull.url,
      state: STATES[run],
      ...runActivity(found, run, trainRun),
      riders: feeders.filter(({ number }) => members.includes(number)).map(rider => cell(rider, culprit ? { culprit: true } : {})),
      ...laneLineage(rows, pull, STATES[run], syncedRuns),
      ...agent,
    };
    return { lane, read: { open: pull, run, found, members } };
  };
  const built = (await Promise.all(trains.map(laneOf))).filter(each => each !== undefined);
  const lanes = built.map(({ lane }) => lane);
  const ran: LaneRead[] = built.map(({ read }) => read);
  const riding = new Set(ran.flatMap(({ members }) => members));
  const runnersFull = ran.some(({ found }) => found !== null && gh.waitingForRunner(found));
  placeInLine(lanes, ran);
  const trainPull = trains.find(({ head }) => head === TRAIN_BRANCH);
  const leftOut = leftOutReasons(trains, rows, leftOutHeads((trainPull && details.get(trainPull.number)?.body) ?? ''));
  const regular = new Set(
    await regularTrainPulls(
      cwd,
      feeders.map(({ number, headSha }) => ({ number, head: headSha })),
    ).catch(() => feeders.map(({ number }) => number)),
  );
  const reason = (pull: gh.OpenPull) => queueReason(pull, details.get(pull.number)?.conflicted === true, leftOut, regular);
  const queued = pulls.filter(pull => !(isTrain(pull) || riding.has(pull.number))).map(pull => ({ pull, reason: reason(pull) }));
  const testing = lanes.some(({ branch, state: at }) => branch === TRAIN_BRANCH && (at === STATES.running || at === STATES.none));
  const departs = await departure(
    cwd,
    testing,
    queued.filter(({ reason: why }) => why === WAITING).map(({ pull }) => pull.headSha),
  );
  const apart = queued.map(({ pull, reason: why }) => cell(pull, { reason: why, ...(departs && why === WAITING ? { departs } : {}) }));
  const working = workingIssues(new Set(pulls.flatMap(pull => issueOf(pull).issue?.number ?? [])), await issues);
  const [{ shown, state }, broke] = await Promise.all([health, breaks]);
  const train = trainRead(
    ran,
    feeders.filter(({ number }) => regular.has(number)),
    details,
  );
  const placed = [...lanes.flatMap(({ state: at, riders }) => riders.map(() => at)), ...apart.map(({ reason: why = '' }) => why)];
  const [machines, counts] = await Promise.all([systemMachines(cwd, state, train), systemCounts(cwd, placed, issueStates)]);
  return {
    lanes,
    apart,
    working,
    nextTrain: { asked: await trainAsked(cwd), runnersFull },
    ...(shown ? { main: shown } : {}),
    machines,
    counts,
    ...(broke ? { breaks: broke } : {}),
  };
};
