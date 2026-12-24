import type { IssuePullRequest } from './fix-pull-requests.js';
import type { Events } from './gh-events.js';

export interface LinkedPullRequest extends IssuePullRequest {
  closes: number[];
}

// Opened, edited (a new `Fixes #N`) and closed change who closes what.
const CHANGES = ['pull_request.opened', 'pull_request.edited', 'pull_request.closed'] as const;

export interface IssuePullRequestMap {
  // Like `issuePullRequests`: newest first, and one closed unmerged only when `closed` asks for it.
  pullRequests: (issue: number, options?: { closed?: boolean }) => Promise<IssuePullRequest[]>;
  // The issues a pull request closes when it merges.
  closes: (pullRequest: number) => Promise<number[]>;
  // Every pull request from the branch, open or closed, newest first (#1468).
  branch: (name: string) => Promise<IssuePullRequest[]>;
  // Reads again on the next ask, for a push or a pull request tf made itself, which no event may report yet.
  refresh: () => void;
  stop: () => void;
}

// The same map over any read of the pull requests, such as the sync's copy.
export const linkedPullRequestMap = (events: Events, readAll: () => Promise<Map<number, LinkedPullRequest>>): IssuePullRequestMap => {
  let version = 0;
  let last: { version: number; pulls: Promise<Map<number, LinkedPullRequest>> } | undefined;
  const stale = () => {
    version += 1;
  };
  // Subscribed on the first ask, so a map nobody reads polls nothing.
  let stops: (() => void)[] | undefined;
  const pulls = () => {
    stops ??= CHANGES.map(type => events.on(type, stale));
    if (last?.version !== version) {
      const pending = readAll();
      const entry = { version, pulls: pending };
      last = entry;
      // A failed read is not kept, so the next ask tries again.
      pending.catch(() => {
        if (last === entry) {
          last = undefined;
        }
      });
    }
    return last.pulls;
  };
  return {
    pullRequests: async (issue, { closed = false } = {}) =>
      [...(await pulls()).values()]
        .filter(pr => pr.closes.includes(issue) && (closed || pr.merged || !pr.closed))
        .map(({ closes: _, ...pr }) => pr)
        .toSorted((a, b) => b.number - a.number),
    closes: async pullRequest => (await pulls()).get(pullRequest)?.closes ?? [],
    branch: async name =>
      [...(await pulls()).values()]
        .filter(pr => pr.branch === name)
        .map(({ closes: _, ...pr }) => pr)
        .toSorted((a, b) => b.number - a.number),
    refresh: stale,
    stop: () => {
      const subscribed = stops ?? [];
      stops = undefined;
      for (const stop of subscribed) {
        stop();
      }
    },
  };
};
