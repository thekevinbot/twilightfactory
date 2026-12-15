import * as gh from 'twilight-gh';
import { loadConfig, timing } from './config.js';
import { currentState, mainFailing } from './current-state.js';
import { requestAgent } from './agent-requests.js';
import { closeAgentTable } from './agent-table.js';
import { entities, listen } from './entity.js';
import { githubRepo } from './github-repo.js';
import { runsInFlight } from './core-in-flight.js';
import { issueRuns } from './core-issues.js';
import { boundedTick, boundedTrainTick } from './main-tick-bound.js';
import { pullRequestEvents } from './pull-request-events.js';
import { addComment, stopAgentEndWatches } from './pull-request-tick.js';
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
import { stopCopyingRulesets } from './ruleset-files.js';
import { releaseCopy } from './release-files.js';
import { changesOnly, message } from './messages.js';

export const tfCore = ({ cwd, config = () => loadConfig(cwd), screen, agents, afterState, agentRequests, ticked, endWatched, releasesChanged }: Host) => {
  const signIn = (verification: Verification) => screen.signIn(verification);
  const { clientFor, socketClient, heldClient } = loopClients();
  const github = async () => clientFor(await githubToken(() => undefined));
  const signedIn = async () => {
    const token = await githubToken(signIn);
    const repo = await githubRepo(cwd);
    screen.signIn(undefined);
    return { token, repo };
  };
  const { track, tracked, whenSignedIn, settled } = runsInFlight(() => stopped, signedIn);
  // A held read waits for the loop's first state read, so it finds that read's answers (#1391).

  const mainSource = mainSources(cwd, clientFor, {
    stopped: () => stopped,
    changed: () => void Promise.all([machines.main(), events?.pull()]),
  });
  const { inputsFor, inputFor } = mainSource;

  const tests = testWatch(unlessRateLimit(error => screen.notify(`tf: tests: ${message(error)}`)));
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
    tests,
    clientFor,
    signedIn,
    stopped: () => stopped,
    track,
    notify: screen.notify,
  });
  const { blockers, trainRun } = issueRun;

  const {
    pullRequest,
    comments: pullRequestComments,
    facts,
  } = pullRequestRuns({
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
        main: boundedTick(tracked(runMain), seconds => screen.state(`error: main's tick did not finish in ${seconds}s`)),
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
              onRulesError: unlessLate(unlessRateLimit(error => screen.notify(`tf: train rules: ${message(error)}`))),
              onFixTrainError: unlessLate(error => screen.notify(`tf: train: ${message(error)}`)),
            }).catch(unlessLate(unlessRateLimit(error => screen.notify(`tf: train: ${message(error)}`)))),
          ),
          seconds => screen.notify(`tf: train: tick did not finish in ${seconds}s`),
          () => screen.notify('tf: train: late tick ended'),
        ),
      },
      ticked,
    ),
  };

  let stopped = false;
  let stopListening: (() => void) | undefined;
  // A new copy of the releases reruns main, whose tick checks for a release.
  const releases = releaseCopy(
    cwd,
    signedIn,
    clientFor,
    () => stopped,
    () => {
      void machines.main();
      releasesChanged?.();
    },
  );
  let events: Awaited<ReturnType<typeof pullRequestEvents>> | undefined;

  const start = ({ conflicts, closed, onError }: Reactions) =>
    timing(cwd)
      .then(({ poll, refresh, watch: every }) => {
        // Stopped while the config loaded.
        if (stopped) {
          return;
        }
        const hub = gh.subscriptions({ github, repo: () => githubRepo(cwd) });
        const { main, pullRequests, agents: tendAgents, scheduled, train } = machines;
        const stops = [
          // Main's own GH reruns it when its runs, head or red issues change; `refresh` stands for the clock.
          listen(hub, { watch: every, timer: refresh }, () => void main()),
          // The timer stands for the pull request agents' processes and worktrees.
          listen(hub, { endpoints: [gh.openPullsEndpoint], watch: every, timer: refresh }, () => void pullRequests()),
          // Agents are processes in worktrees. No listener reaches them, so a timer does.
          listen(hub, { watch: every, timer: refresh }, () => void tendAgents()),
          // The timer stands for git: main's head and the train branch.
          listen(hub, { endpoints: [gh.openPullsEndpoint], watch: every, timer: refresh }, () => void train()),
          // A cron and the agents' state files: the clock stands for both.
          listen(hub, { watch: every, timer: refresh }, () => void scheduled()),
        ];
        void issueRun.run(every, refresh, poll);
        void releases.start();
        stopListening = () => {
          releases.stop();
          stopAgentEndWatches();
          for (const stop of stops) {
            stop();
          }
          hub.stop();
          issueRun.stop();
          stopCopyingRulesets(cwd);
        };
        return githubToken(signIn).then(token =>
          pullRequestEvents(
            cwd,
            signIn,
            onError,
            conflicts,
            closed,
            {
              hub,
              watch: every,
              poll,
              refresh,
              github: clientFor(token),
              // The machines that read the open pull requests rerun once the copy holds what GitHub's list changed to.
              // A closed one reruns them all, folded into one run (#3403).
              onRecord: record => {
                void pullRequest(record.state === 'open' ? record.number : undefined);
                void train();
              },
            },
            number => void pullRequest(number),
            comment => addComment(pullRequestComments, comment),
            facts,
          ),
        );
      })
      .then(source => {
        if (source === undefined || stopListening === undefined) {
          return;
        }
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
    testEvents: async () => tests.events(await signedIn().then(({ token, repo }) => ({ github: clientFor(token), repo })), (await timing(cwd)).poll),
    // A restart reruns every machine once.
    show: () => Promise.all(Object.values(machines).map(rerun => rerun())),
    start,
    stop: async () => {
      stopped = true;
      stopListening?.();
      stopListening = undefined;
      events?.stop();
      events = undefined;
      mainSource.stop();
      tests.stop();
      closeAgentTable(cwd);
      await settled();
    },
  };
};
