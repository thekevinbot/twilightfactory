/**
 * An open issue shows the state machine tf runs for it, drawn as the flowchart in the machine's README, with the state
 * it is in lit and the inputs that decided it (#2535, #2705). It follows tf as the machine moves (#3074), and lists the
 * moves it saw (#2537).
 */
import path from 'node:path';
import type { Locator, Page } from 'playwright-core';
import { beforeEach, describe, expect, test } from 'vitest';
import { openIssue, repo } from '../../../utils/claude-pool.ts';
import { modTab, rowOf } from '../../../utils/mod-tab.ts';
import { openPull } from '../../../utils/train.ts';
import { git } from '../../../utils/train-git.ts';
import { agentState } from '../../../utils/worktrees.ts';

// #7 has its agent at work, #8 a pull request, and nobody has started #6, #11 and #12.
const FILES = {
  ...openIssue(6, 'Nobody yet'),
  ...openIssue(7, 'Agent at it', { labels: ['claim'] }),
  ...openIssue(8, 'In review'),
  'pull-requests/13.json': openPull(repo, 13, 'issue-8', 'a'.repeat(40), {
    fixes: [8],
    autoMerge: true,
  }),
  ...openIssue(11, 'Another'),
  ...openIssue(12, 'A third'),
};

// #7's agent was at work before tf started, so tf's first look at it finds it running.
const prepare = (cwd: string) => {
  const worktree = path.join(cwd, '.worktrees/issue-7');
  git(cwd, 'worktree', 'add', '-q', worktree, '-b', 'issue-7');
  agentState(worktree, 'agent/agent.json', {
    state: 'working',
    pid: process.pid,
  });
  return git(cwd, 'rev-parse', 'HEAD');
};

const machine = (page: Page, name: string) =>
  page.locator(`.issue-view .machine[data-machine="${name}"]`);
const lit = (drawn: Locator) =>
  drawn.locator(':scope > .diagram svg g.node.current');
const input = (drawn: Locator, name: string) =>
  drawn.locator(`:scope > .inputs [data-input="${name}"]`).textContent();
const moves = (drawn: Locator) =>
  drawn
    .locator(':scope > .transitions li')
    .evaluateAll(all =>
      all.map(({ dataset }) => `${dataset.from} to ${dataset.to}`),
    );

// Notes on the page each time it changes with no flowchart in the machine's box.
const watchForBlanks = (drawn: Locator) =>
  drawn.evaluate(figure => {
    const view = figure.closest('.issue-view');
    const { machine: name } = (figure as HTMLElement).dataset;
    new MutationObserver(() => {
      if (!view?.querySelector(`[data-machine="${name}"] > .diagram svg`)) {
        document.body.dataset.blank = 'seen';
      }
    }).observe(view ?? figure, { childList: true, subtree: true });
  });

/** One loop for every test here. Drawing a flowchart loads a large library, so each issue is open and drawn before its test. */
describe("An open issue's machine", () => {
  const tab = modTab(
    FILES,
    '.mod-pane .issue-row[data-number="7"] .emoji:text("🤖")',
    { prepare },
  );
  const open = (number: number) =>
    beforeEach(async () => {
      const { page } = tab();
      await rowOf(page, number).locator('.title').click();
      await lit(machine(page, 'issue')).waitFor({ timeout: 20_000 });
    }, 60_000);

  /** #7's machine has entered its agent's. */
  describe('With an agent at work', () => {
    open(7);

    /** A reader sees where the issue is, and why, at a glance (#2535). */
    test('Its flowchart has the one state it is in lit, and lists its inputs', async () => {
      const issue = machine(tab().page, 'issue');
      expect(await issue.getAttribute('data-state')).toBe('AGENT');
      expect(await lit(issue).allTextContents()).toEqual(['agent.md: issue']);
      expect(await input(issue, 'labels')).toBe('claim');
      expect(await input(issue, 'agentState')).toBe('working');
      expect(await input(issue, 'blocked')).toBe('no');
    });

    /** The agent has a machine of its own, one click further in (#2705). */
    test("A click on the agent draws its machine, on the state it's in", async () => {
      const { page } = tab();
      const agent = machine(page, 'agent');
      await page.getByRole('button', { name: 'agent machine' }).click();
      await lit(agent).waitFor();
      expect(await lit(agent).allTextContents()).toEqual(['WAIT']);
      expect(await input(agent, 'alive')).toBe('yes');
    });
  });

  /** #8's machine waits on its pull request's. */
  describe('With a pull request', () => {
    open(8);

    /** So does the pull request, whose number still links to GitHub (#2705). */
    test("A click on the pull request draws its machine, on the state it's in", async () => {
      const { page } = tab();
      const pull = machine(page, 'pull-request');
      await page.getByRole('button', { name: 'pull-request machine' }).click();
      await lit(pull).waitFor();
      expect(await lit(pull).allTextContents()).toEqual(['WAIT']);
      expect(await input(pull, 'conflicted')).toBe('no');
      expect(
        await pull.getByRole('link', { name: '#13' }).getAttribute('href'),
      ).toBe(`https://github.com/${repo}/pull/13`);
    });
  });

  /** #6 waits until someone claims it. */
  describe('When it moves', () => {
    open(6);

    /** The page used to show the state it opened on until a reload (#3074). #11 moves too, and is not #6's business. */
    test('The flowchart lights the new state, and lists the move with its time', async () => {
      const { page, seed } = tab();
      const issue = machine(page, 'issue');
      expect(await lit(issue).allTextContents()).toEqual(['WAIT']);
      const before = Date.now();
      await seed({
        ...openIssue(11, 'Another', { labels: ['claim'] }),
        ...openIssue(6, 'Nobody yet', { labels: ['claim'] }),
      });
      await lit(issue).getByText('agent.md: issue').waitFor();
      expect(await input(issue, 'labels')).toBe('claim');
      expect(await moves(issue)).toEqual(['WAIT to AGENT']);
      const at = await issue
        .locator(':scope > .transitions time')
        .getAttribute('datetime');
      expect(Date.parse(at ?? '')).toBeGreaterThanOrEqual(before);
      expect(Date.parse(at ?? '')).toBeLessThanOrEqual(Date.now());
    });
  });

  /** #12 waits until someone claims it, as #6 does. */
  describe('While it moves', () => {
    open(12);

    /** The page drew the whole flowchart again to light another state, and its box stood empty until that was done (#3396). */
    test('The flowchart stays on the page', async () => {
      const { page, seed } = tab();
      const issue = machine(page, 'issue');
      await watchForBlanks(issue);
      await seed(openIssue(12, 'A third', { labels: ['claim'] }));
      await lit(issue).getByText('agent.md: issue').waitFor();
      expect(await page.locator('body').getAttribute('data-blank')).toBeNull();
    });
  });
});
