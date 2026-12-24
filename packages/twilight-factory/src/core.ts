import * as gh from 'twilight-gh';
import { loadConfig, refreshMs } from './config.js';
import { currentState, mainFailing } from './current-state.js';
import { requestAgent } from './agent-requests.js';
import { entities, listen } from './entity.js';
import { githubRepo } from './github-repo.js';
import { issueRuns } from './core-issues.js';
import { boundedTick, boundedTrainTick } from './main-tick-bound.js';
import { pullRequestEvents } from './pull-request-events.js';
import { pausedLine, unlessRateLimit } from './rate-limit.js';
import { tickScheduledAgents } from './scheduled-agents.js';
import { testWatch } from './test-run.js';
import { trainTick } from './train.js';
import { guardLate, unlessLate } from './train-tick-scope.js';
import { githubToken, NoClientIdError, type Verification } from './token.js';
import type { Host, Reactions } from './core-host.js';
import { loopClients } from './loop-clients.js';
import { mainSources } from './main-sources.js';
import { pullRequestRuns } from './pull-request-runs.js';
import { releaseFiles } from './release-files.js';
import { changesOnly, message } from './messages.js';

export const tfCore = ({
  cwd,
  config = () => loadConfig(cwd),
  screen,
  agents,
  afterState,
  agentRequests,
  ticked,
  trainUnsynced,
  endWatched,
  releasesChanged,
}: Host) => {
  const signIn = (verification: Verification) => screen.signIn(verification);
  const { clientFor, socketClient, heldClient } = loopClients();
  // Resolves on the first sign-in, so a machine that found none starts then rather than a refresh later (#1384).
  const firstSignIn = Promise.withResolvers<void>();
  const signedIn = async () => {
    const token = await githubToken(signIn);
    const repo = await githubRepo(cwd);
    screen.signIn(undefined);
    firstSignIn.resolve();
    return { token, repo };
  };
  // The other machines leave a failed sign-in to main, so the status shows it once.
  const whenSignedIn = (run: (token: string, repo: string) => Promise<unknown>) => async () => {
    const found = await signedIn().catch(() => undefined);
    if (found) {
      await run(found.token, found.repo);
    }
  };
  // A held read waits for the loop's first state read, so it finds that read's answers (#1391).

  const { inputsFor, inputFor } = mainSources(cwd, clientFor, () => void Promise.all([machines.main(), events?.pull()]));

  const tests = testWatch(cwd);
  // Each reason once, as a skip repeats on every tick of its grace.
  const notifySkip = changesOnly(screen.notify);
  const skipped = (reason: string) => notifySkip(`tf: main: GO did not dispatch: ${reason}`);

  // The system machine, plus what hangs off its state: the red issues' fixes it labels, the release check.
  const runMain = async () => {
    let token: string;
    let repo: string;
    try {
      ({ token, repo } = await signedIn());
    } catch (error) {
      screen.signIn(undefined);
      screen.state(error instanceof NoClientIdError ? error.message : `error: ${message(error)}`);
      return;
    }
    // After the state, so the release check never holds it up.
    // A broken config holds tf back, as a broken app config does, rather than running on guessed settings.
    const draw = ({ state: next, running, fixing, lastRun, started, typical, failing }: Awaited<ReturnType<typeof currentState>>) =>
      screen.state(failing && !fixing?.length ? 'failing' : next, running, fixing, lastRun, { started, typical });
    await config()
      .then(async loaded => {
        // Before the state: a GO draws it and then waits for its run, which held the warning back past the draw.
        screen.warn(loaded.warning);
        return currentState(token, await inputsFor(token, repo), skipped, draw, cwd);
      })
      .then(draw, (error: unknown) => screen.state(gh.isRateLimit(error) ? pausedLine(error) : `error: ${message(error)}`))
      .then(() => afterState?.(clientFor(token), repo));
  };

  const issueRun = issueRuns({
    cwd,
    config,
    agentRequests,
    clientFor,
    signedIn,
    firstSignIn: firstSignIn.promise,
    notify: screen.notify,
    // The scheduled machine reads the issue run's pull requests, so it goes again once they are there.
    firstRead: () => void machines.scheduled(),
  });
  const { blockers, trainRun } = issueRun;

  const { pullRequest, facts } = pullRequestRuns({
    cwd,
    config,
    requests: agentRequests,
    clientFor,
    whenSignedIn,
    notify: screen.notify,
    ...(endWatched ? { endWatched } : {}),
  });

  // One entity per machine; each reruns alone when one of its inputs changes (#448).
  const machines = {
    // The pull request machine, once per open pull request (#782).
    pullRequests: () => pullRequest(),
    ...entities(
      {
        main: boundedTick(runMain, seconds => screen.state(`error: main's tick did not finish in ${seconds}s`)),
        agents: whenSignedIn((token, repo) => agents.tend(token, repo)),
        // The scheduled machine, once per agent in agents/ (#1125).
        scheduled: whenSignedIn(async (token, repo) => {
          const pullRequests = issueRun.pullRequests();
          if (!(agentRequests && pullRequests)) {
            return;
          }
          const launch = (name: string, model?: string) => requestAgent(agentRequests, { kind: 'agent', name, ...(model ? { model } : {}) });
          const first = inputFor(token, repo);
          await tickScheduledAgents(
            { github: clientFor(token), repo, cwd, launch, pullRequests, first, failing: async () => mainFailing(first, (await config()).merge === 'train') },
            unlessRateLimit(error => screen.notify(`tf: scheduled agents: ${message(error)}`)),
          );
        }),
        train: boundedTrainTick(
          whenSignedIn((token, repo) =>
            trainTick({
              cwd,
              github: guardLate(clientFor(token)),
              repo,
              config,
              onUnsynced: trainUnsynced,
              onRulesError: unlessLate(unlessRateLimit(error => screen.notify(`tf: train rules: ${message(error)}`))),
              onFixTrainError: unlessLate(error => screen.notify(`tf: train: ${message(error)}`)),
            })
              .then(again => {
                if (again) {
                  void machines.train();
                }
              })
              .catch(unlessLate(unlessRateLimit(error => screen.notify(`tf: train: ${message(error)}`)))),
          ),
          seconds => screen.notify(`tf: train: tick did not finish in ${seconds}s`),
          () => screen.notify('tf: train: late tick ended'),
        ),
      },
      ticked,
    ),
  };

  // A new copy of the releases reruns main, whose tick checks for a release.
  const releasesCopied = () => {
    void machines.main();
    releasesChanged?.();
  };
  let events: Awaited<ReturnType<typeof pullRequestEvents>> | undefined;

  const start = ({ conflicts, closed, onError }: Reactions) =>
    refreshMs(cwd)
      .then(refresh => {
        const { main, pullRequests, agents: tendAgents, scheduled, train } = machines;
        // The store's events rerun it when main's runs, head or red issues change; `refresh` stands for the clock.
        listen(cwd, { timer: refresh }, () => void main());
        // The timer stands for the pull request agents' processes and worktrees.
        listen(cwd, { tables: ['pull_requests', 'merge_states', 'pull_request_comments', 'sync'], timer: refresh }, () => void pullRequests());
        // Agents are processes in worktrees. No listener reaches them, so a timer does.
        listen(cwd, { timer: refresh }, () => void tendAgents());
        // The timer stands for git: main's head and the train branch.
        listen(cwd, { tables: ['pull_requests', 'runs', 'main', 'sync'], timer: refresh }, () => void train());
        // A cron and the agents' state files: the clock stands for both.
        listen(cwd, { timer: refresh }, () => void scheduled());
        // Again after a failed sign-in, as this tick is what signs in a second time (#1384).
        void issueRun.run(refresh).then(() => void scheduled());
        releaseFiles(cwd, releasesCopied);
        return pullRequestEvents(cwd, onError, conflicts, closed, number => void pullRequest(number), facts);
      })
      .then(source => {
        events = source;
        return source.start();
      })
      .catch(error => {
        // The status already reports a missing client id.
        if (!(error instanceof NoClientIdError)) {
          onError(error);
        }
      });

  return {
    machines,
    // For the loop's socket, so a command asks the loop rather than GitHub.
    gitHub: async () => {
      const { token, repo } = await signedIn();
      return { github: socketClient(token), repo, main: (await inputsFor(token, repo)).first };
    },
    // Sends nothing: answers from what the loop's own reads hold (#1391). With "first", sends only what they don't (#1403).
    heldGitHub: async (mode: true | 'first' = true) => {
      const { token, repo } = await signedIn();
      return { github: heldClient(token, mode), repo, main: (await inputsFor(token, repo)).first, blockers, trainRun };
    },
    testEvents: async () => tests.events(),
    // A setting such as auto-pickup changes what the issue machines decide, so they rerun now (#2377).
    tickIssues: () => issueRun.tick(),
    // A restart reruns every machine once.
    show: () => Promise.all(Object.values(machines).map(rerun => rerun())),
    start,
  };
};
