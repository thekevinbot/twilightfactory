/**
 * What a running train is doing, in its lane's header: its step, how many specs have run, what failed so far, and when
 * it should end (#2574, #2724, #2725). Kevin watches a train here instead of opening its run on GitHub. All of it comes from the
 * sync's copy of the run (#3396).
 */
import { describe, expect, test } from 'vitest';
import { feeder, trainRun, trainStore } from '../../../utils/train.ts';
import { pushTrain } from '../../../utils/train-git.ts';
import { trainsTab } from '../../../utils/trains-tab.ts';
import { timeLeft } from '../../../utils/until.ts';

const repo = 'acme/widgets';
const minutesAgo = (minutes: number) =>
  new Date(Date.now() - minutes * 60_000).toISOString();

const runningJob = (id: number, name: string, step: string) => ({
  id,
  name,
  status: 'in_progress',
  conclusion: '',
  startedAt: minutesAgo(10),
  completedAt: '',
  step,
});

// Run 900 of #40's train started ten minutes ago, with its main job in `step`. The short job beside it, which runs a few
// specs on Claude Code itself, comes first in the list.
const inStep = (sha: string, step: string) =>
  trainRun(repo, 900, 'train', sha, {
    status: 'in_progress',
    conclusion: null,
    pullRequests: [40],
    createdAt: minutesAgo(10),
    startedAt: minutesAgo(10),
    updatedAt: minutesAgo(1),
    jobs: [
      runningJob(9, 'Real Claude Code', 'Set up job'),
      runningJob(7, 'Train tests', step),
    ],
  });

// A green train run, `ago` minutes back, that took `minutes`.
const green = (id: number, ago: number, minutes: number) =>
  trainRun(repo, id, 'train', `${id}`.repeat(20), {
    createdAt: minutesAgo(ago),
    startedAt: minutesAgo(ago),
    updatedAt: minutesAgo(ago - minutes),
  });

/** One train, #40, carrying #12 and ten minutes into its run. */
describe('A running train', () => {
  let train = '';
  const tab = trainsTab(
    repo,
    [12],
    checkout => {
      train = pushTrain(checkout.cwd, checkout.main, checkout.heads);
      return {
        ...trainStore(checkout, [
          feeder(checkout, 12),
          { number: 40, head: 'train', sha: train },
        ]),
        'runs/100.json': green(100, 260, 38),
        'runs/101.json': green(101, 320, 40),
        'runs/102.json': green(102, 380, 42),
        'runs/900.json': inStep(train, 'Specs'),
        [`check-runs/${train}.json`]: {
          sha: train,
          checkRuns: [
            {
              id: 8,
              name: 'tests progress',
              status: 'in_progress',
              conclusion: null,
              title: '312/545',
              summary:
                'a.test.ts > It opens the pane\n  AssertionError: expected 1 to be 2\nb.test.ts > It lands the train\n  Error: timed out',
            },
          ],
        },
      };
    },
    'section.lane[data-branch="train"]',
  );
  const header = () =>
    tab().page.locator('section.lane[data-branch="train"] > header');

  /** Kevin asked how far along a train is, not only that it runs (#2725). */
  test('says how many specs ran and failed, and for how long', async () => {
    expect(
      await header().locator('.state').textContent({ timeout: timeLeft() }),
    ).toMatch(/running specs, 312 of 545, 2 failed, 1[01]m$/);
  });

  /** The failures so far, so a broken change shows before its train ends (#2725). */
  test('lists each failed spec with its message', async () => {
    const failed = tab().page.locator(
      'section.lane[data-branch="train"] .failures li',
    );
    await expect
      .poll(() => failed.count(), { timeout: timeLeft(), interval: 10 })
      .toBe(2);
    expect(await failed.locator('.name').allInnerTexts()).toEqual([
      'a.test.ts > It opens the pane',
      'b.test.ts > It lands the train',
    ]);
    expect(await failed.locator('.message').allInnerTexts()).toEqual([
      'AssertionError: expected 1 to be 2',
      'Error: timed out',
    ]);
  });

  /** Recent green trains took 40 minutes, and this one has run 10, so tf's countdown clock has 30 left (#2952). */
  test('counts down to when it should end', async () => {
    expect(
      await header()
        .locator('.countdown')
        .getAttribute('aria-label', { timeout: timeLeft() }),
    ).toMatch(/^the run should end in (?:29|30)m$/);
  });

  /** A click on the header goes to the job with the specs, whose page holds the live log (#2574), not to the short one beside it (#3396). */
  test('links to its running job', async () => {
    expect(
      await header()
        .locator('a.run')
        .getAttribute('href', { timeout: timeLeft() }),
    ).toBe(`https://github.com/${repo}/actions/runs/900/job/7`);
  });

  /** The steps after the specs have names of their own; a train in one once read "setting up" (#2918). */
  test.each([
    ['Set up job', 'setting up'],
    ['Timing budgets', 'running timing budgets'],
    ['Spec prose', 'running spec prose'],
    ['GitHub sync specs', 'running GitHub sync specs'],
    ['Real Claude Code', 'waiting for the specs on real Claude Code'],
    ['Complete job', 'finishing'],
  ])('in its "%s" step says it is %s', async (step, doing) => {
    await tab().seed({ 'runs/900.json': inStep(train, step) });
    await expect
      .poll(() => header().locator('.state').textContent(), {
        timeout: timeLeft(),
        interval: 10,
      })
      .toContain(`${doing}, 1`);
  });
});
