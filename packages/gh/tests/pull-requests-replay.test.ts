/**
 * gh's pull request poll: which events it fires from the list of pull requests, across polls (#71).
 */
import { randomUUID } from 'node:crypto';
import { inspect } from 'node:util';
import * as gh from '../src/index.js';
import { expect, test, vi } from 'vitest';
import { requestLog, wiremockEnv, wiremockToken } from '../../../tests/utils-scheduled-to-be-deleted/wiremock.js';

const repo = 'thekevinscott/twilightfactory';

// The fixture's recent changes are stamped 2099, so they fall after any real `since`; the rest are stamped 2020.
// Each poll reads the pull request list once, so `polls` reads of it are `polls` polls.
const poll = async (polls: number) => {
  const log = randomUUID();
  wiremockEnv('gh/pulls', log, 'gho_gh');
  let reads = 0;
  let done: () => void = () => undefined;
  const finished = new Promise<void>(resolve => {
    done = resolve;
  });
  const fetch = async (url: string, init: RequestInit) => {
    const response = await globalThis.fetch(url, init);
    reads += 1;
    if (reads >= polls) {
      done();
    }
    return response;
  };
  const hub = new gh.GH({
    github: gh.client(wiremockToken(log, 'gho_gh'), { request: { fetch } }),
    repo,
    interval: 10,
    onError: error => process.stderr.write(`${inspect(error)}\n`),
  });
  const seen: gh.GitHubEvent[] = [];
  for (const type of ['pull_request.opened', 'pull_request.edited', 'pull_request.closed'] as const) {
    hub.on(type, event => void seen.push(event));
  }
  await finished;
  await hub.stop();
  return { events: seen, requests: requestLog(log) };
};

const pr = (number: number, title: string) => ({
  number,
  nodeId: `PR_node${number}`,
  title,
  url: `https://github.com/${repo}/pull/${number}`,
  draft: number === 21,
  author: 'thekevinbot',
  head: `branch-${number}`,
  base: 'main',
});

const open = [
  { type: 'pull_request.opened', via: 'poll', key: '21', data: pr(21, 'Opened after the first poll') },
  { type: 'pull_request.opened', via: 'poll', key: '24', data: pr(24, 'Open since before tf started') },
];

/** After a restart tf has no memory, so the first poll fires every open pull request for the machines to pick up. */
test('It fires the open pull requests on the first poll after a start', async () => {
  const { events, requests } = await poll(1);
  expect(events).toEqual(open);
  expect(requests.map(({ method, url }) => ({ method, url }))).toEqual([
    { method: 'GET', url: `https://api.github.com/repos/${repo}/pulls?state=all&sort=updated&direction=desc&per_page=100&page=1` },
  ]);
});

/** A pull request merged or closed since the last poll fires closed, with merged telling the two apart. */
test('It fires closed pull requests on a later poll', async () => {
  const { events } = await poll(2);
  expect(events).toEqual([
    ...open,
    {
      type: 'pull_request.closed',
      via: 'poll',
      key: '22:2099-01-01T00:00:00Z',
      data: { ...pr(22, 'Merged after the first poll'), merged: true },
    },
    {
      type: 'pull_request.closed',
      via: 'poll',
      key: '23:2099-01-01T00:00:00Z',
      data: { ...pr(23, 'Closed after the first poll'), merged: false },
    },
  ]);
});

/** An unchanged pull request fires no edit, so a quiet poll doesn't wake the machines. */
test('It fires no edit when nothing about a pull request changed between polls', async () => {
  const { events } = await poll(3);
  expect(events.map((event: { type: string }) => event.type)).not.toContain('pull_request.edited');
});

/** A listener added late still gets the current open pull requests at once, rather than waiting an hour for the next poll. */
test('It emits the open pull requests to a new pull_request listener at once, with an hour between polls', async () => {
  const log = randomUUID();
  wiremockEnv('gh/pulls', log, 'gho_gh');
  const hub = new gh.GH({ github: gh.client(wiremockToken(log, 'gho_gh')), repo, interval: 3_600_000, onError: () => undefined });
  const seen: gh.GitHubEvent[] = [];
  hub.on('pull_request', event => void seen.push(event));
  await vi.waitFor(() => expect(seen).toHaveLength(2));
  await hub.stop();
  expect(seen).toEqual(open);
});
