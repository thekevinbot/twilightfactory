/**
 * gh's shared subscriptions: every machine watching one endpoint shares a single poll with ETags, to save the rate limit all of tf and its agents share (#448).
 */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import * as gh from '../src/index.js';
import { expect, onTestFinished, test, vi } from 'vitest';
import { replay } from './replay.js';

const repo = 'thekevinscott/twilightfactory';
const ISSUES = 'api.github.com/repos/thekevinscott/twilightfactory/issues';

// One open issue, with an ETag so the replay answers an unchanged read with 304, as GitHub does.
const fixture = () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'tf-subscriptions-'));
  mkdirSync(path.join(dir, path.dirname(ISSUES)), { recursive: true });
  const write = (numbers: number[]) => {
    writeFileSync(path.join(dir, `${ISSUES}.json`), JSON.stringify(numbers.map(number => ({ number, title: `Issue ${number}` }))));
    writeFileSync(path.join(dir, `${ISSUES}.headers.json`), JSON.stringify({ etag: `"issues-${numbers.join('-')}"` }));
  };
  write([1]);
  const { fetch, requests } = replay(dir);
  const reads = () => requests.filter(({ url }) => url.includes('/issues?')).length;
  const client = (token: string) => gh.client(token, { request: { fetch } });
  const hub = (token: string) => {
    const watched = gh.subscriptions({ github: async () => client(token), repo });
    onTestFinished(() => watched.stop());
    return watched;
  };
  return {
    reads,
    client,
    hub,
    change: () => {
      write([2, 1]);
    },
  };
};

/** Two subscribers to one endpoint cost one poll, and an unchanged 304 calls no one. */
test('Machines watching the same endpoint share one poll, and each hears every change', async () => {
  const { reads, change, hub } = fixture();
  const watched = hub('gho_subscriptions_shared');
  const pane = vi.fn();
  const epics = vi.fn();
  watched.subscribe(gh.openIssuesEndpoint, 20, pane);
  watched.subscribe(gh.openIssuesEndpoint, 20, epics);
  await vi.waitFor(() => expect(pane).toHaveBeenCalledTimes(1));
  await sleep(200);
  // One poll every 20ms makes about ten reads in 200ms; two polls would make twenty.
  expect(reads()).toBeLessThanOrEqual(14);
  expect(pane).toHaveBeenCalledTimes(1);
  change();
  await vi.waitFor(() => expect(pane).toHaveBeenCalledTimes(2));
  await vi.waitFor(() => expect(epics).toHaveBeenCalledTimes(2));
});

/** The poll runs at the shortest interval asked for, and goes back to the slower one when that subscriber leaves. */
test('The endpoint polls as often as its most eager subscriber asks, and slows when that one leaves', async () => {
  const { reads, hub } = fixture();
  const watched = hub('gho_subscriptions_eager');
  watched.subscribe(gh.openIssuesEndpoint, 60_000, () => undefined);
  const eager = watched.subscribe(gh.openIssuesEndpoint, 20, () => undefined);
  await sleep(200);
  expect(reads()).toBeGreaterThanOrEqual(5);
  eager();
  await sleep(40);
  const after = reads();
  await sleep(100);
  expect(reads()).toBe(after);
});

/** A webhook only says something changed; the ping reads the endpoint now so tf acts at once. */
test('A webhook ping reads the endpoint at once instead of waiting for its poll', async () => {
  const { reads, change, hub } = fixture();
  const watched = hub('gho_subscriptions_ping');
  const listener = vi.fn();
  watched.subscribe(gh.openIssuesEndpoint, 60_000, listener);
  watched.ping(gh.openIssuesEndpoint.route);
  await vi.waitFor(() => expect(listener).toHaveBeenCalledTimes(1));
  change();
  watched.ping(gh.openIssuesEndpoint.route);
  await vi.waitFor(() => expect(listener).toHaveBeenCalledTimes(2));
  expect(reads()).toBe(2);
});

/** Two reads in flight for the same endpoint and token become one request. */
test('Concurrent reads of the same endpoint through one token share a single request', async () => {
  const { reads, client } = fixture();
  const read = () =>
    client('gho_subscriptions_coalesce').request(`GET ${gh.openIssuesEndpoint.route}`, {
      owner: 'thekevinscott',
      repo: 'twilightfactory',
      ...gh.openIssuesEndpoint.params,
    });
  const [first, second] = await Promise.all([read(), read()]);
  expect(first.data).toEqual(second.data);
  expect(reads()).toBe(1);
});
