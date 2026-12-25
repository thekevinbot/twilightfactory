/**
 * What tf does with the commits of a scheduled agent's run: they become a pull request, and the next run waits until that
 * one is merged or closed (#1120). The agent never touches GitHub itself. Each spec runs `tf run` on a repo whose agent
 * just finished with commits, and reads what tf sends GitHub (#3396).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, test } from 'vitest';
import { autoMerged, commit } from '../../../utils/delivery.ts';
import { agentsOnMain } from '../../../utils/scheduled.ts';
import {
  openPull,
  startTrain,
  trainStore,
  warmTrain,
} from '../../../utils/train.ts';
import { git, trainCheckout } from '../../../utils/train-git.ts';
import { settledAfter, until } from '../../../utils/until.ts';

const repo = 'acme/widgets';
// Fires once a year, so a spec knows the fire a run answers.
const YEARLY = '0 0 1 1 *';
const YEAR = new Date().getUTCFullYear();
const THIS_YEAR = `${YEAR}-01-01T00:00:00.000Z`;
const LAST_YEAR = `${YEAR - 1}-01-01T00:00:00.000Z`;

// qa's run that answered the fire of `due` has finished with two commits. The witness is due, so its start shows tf has
// looked at every agent.
const qaFinished = (due: string, merge: 'main' | 'train' = 'train') => {
  warmTrain(repo, {
    merge,
    onMain: agentsOnMain({
      qa: { cron: YEARLY },
      witness: { cron: YEARLY },
    }),
  });
  let ready: { checkout: Awaited<ReturnType<typeof trainCheckout>> };
  let head = '';
  beforeEach(async () => {
    const checkout = await trainCheckout(repo, []);
    const { cwd } = checkout;
    const dir = path.join(cwd, '.worktrees/agent-qa');
    git(cwd, 'worktree', 'add', '-q', '--no-track', dir, '-b', 'agent-qa');
    commit(dir, 'a.txt', 'one\n', 'Cover the help text', 'It had no spec.');
    head = commit(dir, 'a.txt', 'two\n', 'Fix a typo');
    mkdirSync(path.join(dir, '.state/scheduled'), { recursive: true });
    writeFileSync(path.join(dir, '.state/.gitignore'), '*\n');
    writeFileSync(
      path.join(dir, '.state/scheduled/agent.json'),
      JSON.stringify({ state: 'complete', tries: 1, due }),
    );
    ready = { checkout };
  }, 60_000);
  // tf sees the finished run once the store is there, with pull request #40 from it when `pull` is given.
  return async (pull?: Record<string, unknown>) => {
    const { checkout } = ready;
    const loop = await startTrain(checkout, {
      ...trainStore(checkout, []),
      ...(pull
        ? {
            'pull-requests/40.json': openPull(repo, 40, 'agent-qa', head, pull),
          }
        : {}),
    });
    const opened = async () =>
      (await loop.github.requests())
        .filter(
          ({ method, absoluteUrl }) =>
            method === 'POST' && absoluteUrl.endsWith(`/repos/${repo}/pulls`),
        )
        .map(({ body }) => JSON.parse(body))
        .filter(({ head: from }) => from === 'agent-qa');
    const started = (name: string) =>
      loop
        .starts()
        .some(request => (request as { name?: string }).name === name);
    return {
      loop,
      opened,
      started,
      // The witness's start, then the end of all tf was doing.
      looked: () => settledAfter(loop.output, /^agent: start .*"witness"/m),
      pushed: () => git(checkout.origin, 'rev-parse', 'agent-qa') === head,
    };
  };
};

const PULL = {
  head: 'agent-qa',
  base: 'main',
  title: 'Cover the help text',
  body: `It had no spec.\n\nFrom the scheduled agent \`qa\`, on its run due ${THIS_YEAR} (agents/qa/).`,
};

/** tf never turns on auto-merge for a pull request a train lands (#1802). */
describe('Under trains, a scheduled agent that finished with commits', () => {
  const qa = qaFinished(THIS_YEAR);

  /** The first commit names it, and its last line says which run it came from (#1120). */
  test('has its branch pushed and a pull request opened, for a train to land', async () => {
    const { looked, loop, opened, pushed } = await qa();
    expect(await until(async () => (await opened()).length > 0)).toBe(true);
    expect(await looked()).toBe(true);
    expect(pushed()).toBe(true);
    expect(await opened()).toMatchObject([PULL]);
    expect(autoMerged(await loop.github.requests())).toBe(false);
  });
});

/** With no train to land it, the pull request merges by itself once its checks pass (#1120). */
describe('Without trains, a scheduled agent that finished with commits', () => {
  const qa = qaFinished(THIS_YEAR, 'main');

  /** Nobody waits on it, as with an issue's pull request. */
  test('has a pull request opened with auto-merge on', async () => {
    const { loop, opened } = await qa();
    expect(
      await until(async () => autoMerged(await loop.github.requests())),
    ).toBe(true);
    expect(await opened()).toMatchObject([PULL]);
  });
});

/** Its cron has fired since the run that opened pull request #40. */
describe('A scheduled agent whose cron fired again', () => {
  const qa = qaFinished(LAST_YEAR);

  /** The run's worktree is also the pull request's, so two agents would share it (#1125). */
  test('starts no new run while the pull request from its last run is open', async () => {
    const { looked, opened, started } = await qa({});
    expect(await looked()).toBe(true);
    expect(started('qa')).toBe(false);
    expect(await opened()).toEqual([]);
  });

  /** Merged or closed, the last run is over (#1120). */
  test('starts a new run once that pull request is closed', async () => {
    const { opened, started } = await qa({ state: 'closed' });
    expect(await until(() => started('qa'))).toBe(true);
    expect(await opened()).toEqual([]);
  });
});
