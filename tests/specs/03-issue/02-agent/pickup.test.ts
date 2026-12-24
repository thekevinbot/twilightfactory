/**
 * Which open issues tf starts an agent on: a claimed one, or with auto-pickup on any open one, but never one labeled
 * icebox or blocked by an open issue (#2377). The spec reads from `tf run`'s output which agents tf asks its mod to
 * start, with the issues in the sync's store (#3396).
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { beforeEach, describe, expect, test } from 'vitest';
import { seedStore } from '../../../utils/store.ts';
import { startTrain, trainStore, warmTrain } from '../../../utils/train.ts';
import { trainCheckout } from '../../../utils/train-git.ts';
import { settledAfter, until } from '../../../utils/until.ts';

const repo = 'acme/widgets';
warmTrain(repo);

const issue = (
  number: number,
  labels: string[],
  more: Record<string, unknown> = {},
) => ({
  number,
  title: `Issue ${number}`,
  body: '',
  state: 'open',
  labels,
  author: 'thekevinbot',
  url: `https://github.com/${repo}/issues/${number}`,
  createdAt: '2026-12-14T00:00:00Z',
  ...more,
});

// #91 is claimed, #92 claimed and iceboxed, #93 claimed and blocked by #94, and #94 and #96 have no labels.
const issues = async () => {
  const checkout = await trainCheckout(repo, []);
  const loop = await startTrain(checkout, {
    ...trainStore(checkout, []),
    'issues/91.json': issue(91, ['claim']),
    'issues/92.json': issue(92, ['claim', 'icebox']),
    'issues/93.json': issue(93, ['claim'], { blockedBy: 1, blockers: [94] }),
    'issues/94.json': issue(94, []),
    'issues/96.json': issue(96, []),
  });
  const names = () =>
    [
      ...new Set(loop.starts().map(({ kind, number }) => `${kind} #${number}`)),
    ].sort();
  await until(() => names().length > 0, 30_000);
  return { checkout, loop, names };
};

/** tf picks the open issues to start agents on. */
describe('Picking up issues', () => {
  let at: Awaited<ReturnType<typeof issues>>;
  beforeEach(async () => {
    at = await issues();
  }, 60_000);

  /** Unclaimed issues wait for a claim, and the iceboxed and blocked ones wait whatever their labels. */
  test('With auto-pickup off, only a claimed issue that is neither iceboxed nor blocked gets an agent', async () => {
    const { loop, names } = at;
    await settledAfter(loop.output, loop.output().length, 300);
    expect(names()).toEqual(['issue #91']);
  });

  /** Turning auto-pickup on with `tf set` while the loop runs starts an agent on every other open issue it may work. */
  test('With auto-pickup on, every open issue gets an agent except the iceboxed and the blocked one', async () => {
    const { checkout, loop, names } = at;
    await promisify(execFile)('tf', ['set', 'auto-pickup', 'true'], {
      cwd: checkout.cwd,
      env: { ...process.env, ...loop.env },
    });
    await until(() => names().length >= 3);
    await settledAfter(loop.output, loop.output().length, 300);
    expect(names()).toEqual(['issue #91', 'issue #94', 'issue #96']);
  });

  /** tf reads the setting from `.twilightfactory/state.json`, so a change to that file counts as soon as tf has read it, not at the next minute's look (#3396). */
  test('Auto-pickup turned on in the settings file starts the agents at once', async () => {
    const { checkout, names } = at;
    const saved = { 'state.json': { 'auto-pickup': true } };
    await seedStore(checkout.cwd, saved, false);
    await until(() => names().length >= 3);
    expect(names()).toEqual(['issue #91', 'issue #94', 'issue #96']);
  });
});
