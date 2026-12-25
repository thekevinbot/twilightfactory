import * as gh from 'twilight-gh';
import type { AgentRequests } from './agent-requests.js';
import type { Config } from './config.js';
import { entity } from './entity.js';
import { stopClosedAgents } from './closed-pull-requests.js';
import { forget, forgetAll } from './machine-states.js';
import { storedMergeStates } from './merge-states.js';
import { message } from './messages.js';
import { keepHeads, pullRequestFacts } from './pull-request-facts.js';
import { storedOpenPulls } from './pull-request-files.js';
import { type PullRequestTick, tickPullRequest } from './pull-request-tick.js';
import { trainViewOf } from './pull-request-train.js';

interface PullRequestRuns {
  cwd: string;
  requests: AgentRequests;
  clientFor: (token: string) => ReturnType<typeof gh.client>;
  whenConfigured: (run: (token: string, repo: string, config: Config) => Promise<unknown>) => () => Promise<void>;
  notify: (text: string) => void;
  endWatched?: (number: number) => void;
}

interface Look {
  // The newest one asked for, which its next run takes.
  tick: PullRequestTick;
  run: () => Promise<void>;
}

const once = <T>(read: () => Promise<T>) => {
  let started: Promise<T> | undefined;
  return () => {
    started ??= read();
    return started;
  };
};

const forgetOthers = (open: Map<number, unknown>) => {
  forgetAll('pull-request', id => open.has(Number(id)));
  forgetAll('agent', id => !id.startsWith('pr #') || open.has(Number(id.slice('pr #'.length))));
};

export const pullRequestRuns = ({ cwd, requests, clientFor, whenConfigured, notify, endWatched }: PullRequestRuns) => {
  // Every refresh tries again, so each failure is shown once.
  const shown = new Set<string>();
  const failed = (subject: string, error: unknown) => {
    const line = `tf: ${subject}: ${message(error)}`;
    if (!(gh.isRateLimit(error) || shown.has(line))) {
      notify(line);
    }
    shown.add(line);
  };
  const pullRequestFailed = (number: number, error: unknown) => failed(`pull request #${number}`, error);

  // Each open pull request's commit dates, read once (#1402).
  const facts = pullRequestFacts();
  const tickOf = (token: string, repo: string, merge: Config['merge']): PullRequestTick => {
    const github = clientFor(token);
    const open = once(async () => new Map((await storedOpenPulls(cwd)).map(pull => [pull.number, pull])));
    return {
      github,
      repo,
      cwd,
      requests,
      onAgentEnd: number => void pullRequest(number),
      ...(endWatched ? { onEndWatched: endWatched } : {}),
      facts,
      merge,
      open,
      mergeStates: once(async () => storedMergeStates(cwd, new Map([...(await open()).values()].map(({ number, headSha }) => [number, headSha])))),
      trainView: once(trainViewOf({ cwd, merge })),
    };
  };

  // Each pull request is an entity of its own: its looks never overlap, and one that waits for its agent to start holds
  // up no other's (#3396).
  const looks = new Map<number, Look>();
  const lookAt = async (own: Look, number: number) => {
    const { tick } = own;
    const pr = (await tick.open()).get(number);
    if (pr) {
      await tickPullRequest(tick, pr);
      return;
    }
    // Closed, maybe while its last look was starting its agent. A newer tick has a look of its own coming.
    if (own.tick === tick) {
      looks.delete(number);
    }
    forget('pull-request', number);
    forget('agent', `pr #${number}`);
    void stopClosed();
  };
  const look = (tick: PullRequestTick, number: number) => {
    const own: Look = looks.get(number) ?? {
      tick,
      run: entity(() => lookAt(own, number).catch((error: unknown) => pullRequestFailed(number, error))),
    };
    own.tick = tick;
    looks.set(number, own);
    void own.run();
  };

  const stopEveryClosed = entity(
    whenConfigured(async (token, repo) => {
      const heads = (await storedOpenPulls(cwd)).map(({ head }) => head);
      await stopClosedAgents({ github: clientFor(token), repo, cwd, requests }, heads, pullRequestFailed);
    }),
  );
  const stopClosed = () => stopEveryClosed().catch((error: unknown) => failed('closed pull requests', error));

  // Pull requests whose events asked for their machine alone (#1112), and whether every open one's is due.
  const due = new Set<number>();
  let everyDue = false;
  const lookAtDue = entity(
    whenConfigured(async (token, repo, { merge }) => {
      const every = everyDue;
      const numbers = new Set(due);
      everyDue = false;
      due.clear();
      const tick = tickOf(token, repo, merge);
      if (every) {
        const open = await tick.open();
        for (const number of open.keys()) {
          numbers.add(number);
        }
        forgetOthers(open);
        keepHeads(
          facts,
          [...open.values()].map(({ headSha }) => headSha),
        );
        void stopClosed();
      }
      for (const number of numbers) {
        look(tick, number);
      }
    }),
  );
  const pullRequest = (number?: number) => {
    if (number === undefined) {
      everyDue = true;
    } else {
      due.add(number);
    }
    return lookAtDue().catch((error: unknown) => failed('pull requests', error));
  };
  return { pullRequest };
};
