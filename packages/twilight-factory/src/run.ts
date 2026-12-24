import { resolve as absolute } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { activeSession, type LoopReads, loopAnswers, serveActiveSession } from './active-session.js';
import { onRan } from './machine-runs.js';
import { githubRepo } from './github-repo.js';
import { nextChange, sayChanged } from './changed-lines.js';
import type { loopCore } from './loop-core.js';
import { followMachines } from './machine-states.js';
import { ALREADY_RUNS } from './loop-socket.js';
import { orMissing } from './missing.js';

const FIRST_READ_MS = 100;

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

// Loaded on the review site's first read, so the loop starts without marked.
const reviewFiles = () => import('./review-files.js');
const repoFiles = () => import('./repo-files.js');
const settingsModule = () => import('./settings.js');
const scheduledModule = () => import('./scheduled-agents.js');

type CoreReads = ReturnType<typeof loopCore>;

// tf's loop with no screen: it prints what a screen would show, each line once until it changes.
// The Claude Code mod runs the issue agents from the `agent:` lines START_AGENT and STOP_AGENT print (#805).
export const run = (cwd: string, { ticks = false, pane = false }: { ticks?: boolean; pane?: boolean } = {}) => {
  const onError = (error: unknown) => process.stderr.write(`tf: ${message(error)}\n`);
  // The review site's open toast streams; only while a page listens (#2109).
  const noticeListeners = new Set<(line: string) => void>();
  const printNotice = (text: string) => {
    const line = `notice: ${text}`;
    process.stdout.write(`${line}\n`);
    for (const listener of noticeListeners) {
      listener(line);
    }
  };
  // The machines and GitHub's client load once the socket listens, so a command that reads neither answers while they
  // load, and one that reads them waits (#3659).
  const loaded = Promise.withResolvers<CoreReads>();
  const githubClient = async () => {
    await loaded.promise;
    return import('twilight-gh');
  };
  const later = <Key extends keyof CoreReads>(key: Key) =>
    (async (...args: unknown[]) => ((await loaded.promise)[key] as (...each: unknown[]) => Promise<unknown>)(...args)) as CoreReads[Key];
  const reads: LoopReads = {
    // The store alone answers it, so the pane draws before the machines load.
    state: async () => (await import('./store-snapshot.js')).storeSnapshot(cwd, await githubRepo(cwd)),
    status: later('status'),
    // Sends the issue's own read when the loop holds none, so the view shows its body and comments.
    machine: async (query: URLSearchParams) => (await import('./machine-views.js')).machineView(cwd, query),
    issue: later('issue'),
    issues: later('issues'),
    prompt: later('prompt'),
    agentPrompt: async (name: string) => ({
      prompt: await orMissing(`scheduled agent ${name} in agents/`, async () => (await scheduledModule()).scheduledAgentPrompt(cwd, name)),
    }),
    worktree: async (number: number) => {
      const { agentWorktree, ensureWorktree, issueBranch } = await import('./agent-worktree.js');
      const branch = issueBranch(number);
      await ensureWorktree(cwd, await agentWorktree(cwd, branch), branch);
      return {};
    },
    stopProcesses: async (dir: string) => {
      const [{ worktreesDir }, { inside, stopFrom }] = await Promise.all([import('./agent-worktree.js'), import('./worktree-processes.js')]);
      const [root, worktree] = [await worktreesDir(cwd), absolute(dir)];
      if (worktree === root || !inside(root, worktree)) {
        throw new Error(`${dir} is not one of tf's worktrees`);
      }
      await stopFrom(worktree);
      return {};
    },
    settings: {
      list: async () => (await settingsModule()).listSettings(cwd),
      set: async (key: string, value: unknown) => {
        await (await settingsModule()).writeSetting(cwd, key, value);
        void loaded.promise.then(core => core.settingChanged());
        return {};
      },
    },
    agents: async () => (await import('./scheduled-list.js')).listScheduledAgents(cwd),
    live: async () => {
      const session = await activeSession(await githubRepo(cwd)).catch(() => undefined);
      return (await import('./live-agents.js')).liveAgents(cwd, session);
    },
    runAgent: later('runAgent'),
    test: later('test'),
    reviews: {
      list: async () => (await reviewFiles()).listReviewFiles(cwd),
      image: async (hash: string, name: string) => (await reviewFiles()).reviewImagePath(cwd, hash, name),
      mark: async (hashes: string[]) => (await reviewFiles()).markReviewFilesReviewed(cwd, hashes),
      fileIssue: async (hash: string, text: string) => (await reviewFiles()).fileReviewIssue(cwd, hash, text),
      changed: async (seen: number) => (await reviewFiles()).reviewChanges(cwd, seen),
      diff: async (hash: string) => (await reviewFiles()).reviewDiff(cwd, hash),
      pullRequest: async (hash: string) => (await reviewFiles()).reviewPullRequest(cwd, hash),
    },
    files: async (file: string) => {
      const entry = await (await repoFiles()).repoEntry(cwd, file);
      if (entry === undefined) {
        return;
      }
      const repo = await githubRepo(cwd);
      return { repo: repo.split('/').at(-1), ...entry };
    },
    start: later('start'),
    icebox: later('icebox'),
    close: later('close'),
    release: later('release'),
    startTrain: later('startTrain'),
    fork: later('fork'),
    dispatch: later('dispatch'),
    notices: listener => {
      noticeListeners.add(listener);
      return () => noticeListeners.delete(listener);
    },
    machines: followMachines,
    system: later('system'),
    failing: later('failing'),
    analytics: later('analytics'),
    flakes: async since => (await import('./flakes.js')).flakes(cwd, since),
    openings: async () => ({ openings: await (await import('./issue-files.js')).issueOpenings(cwd) }),
    bugIssues: async () => ({ issues: await (await import('./issue-files.js')).bugIssues(cwd) }),
    systemChanges: onRan,
    changed: nextChange,
  };
  // A second loop for the repository would unlink the running one's socket and act on GitHub beside it (#1635).
  const listened = Promise.withResolvers<void>();
  const firstRead = Promise.withResolvers<void>();
  const serving = githubRepo(cwd).then(async repo => {
    if (await loopAnswers(repo)) {
      process.stderr.write(`tf: a loop for ${repo} already runs; this one exits\n`);
      // biome-ignore lint/nursery/noProcessExit: nothing has started yet, and the running loop is the one to keep.
      process.exit(ALREADY_RUNS);
    }
    // Under `--ticks` only: the count of state reads must include the first.
    const { serving: counted } = ticks ? (await import('./tick-lines.js')).tickServing(true, githubClient()) : {};
    reads.serving = path => {
      const answered = counted?.(path);
      return () => {
        answered?.();
        firstRead.resolve();
      };
    };
    // The mod's pane reads at once on this line, not on a timer, and shows no failure for a socket not yet up.
    serveActiveSession(repo, reads, {
      listening: () => {
        sayChanged('changed: loop');
        listened.resolve();
      },
    });
    await listened.promise;
    // Loading the machines blocks the event loop, so under the mod it waits for the pane's first read, or a moment.
    if (pane) {
      await Promise.race([firstRead.promise, sleep(FIRST_READ_MS)]);
    }
  }, onError);
  // A failed load rejects unhandled, so cli.ts's crash handler rebuilds and exits, as a failed static import did (#1176).
  void serving.then(() => import('./loop-core.js')).then(core => loaded.resolve(core.loopCore(cwd, { ticks, onError, printNotice })));
};
