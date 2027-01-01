/**
 * The mod tab's status row opens what the terminal's does: the run menu (#2109), tf's settings and the scheduled agents
 * (#2108, #2117). Each acts through tf's loop, and tf says what happened in a toast.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Page } from 'playwright-core';
import { beforeEach, describe, expect, test } from 'vitest';
import { addressOf } from '../../../utils/browser.ts';
import { openIssue, repo } from '../../../utils/claude.ts';
import { modTab } from '../../../utils/mod-tab.ts';
import { mainRun } from '../../../utils/store.ts';
import { openPull } from '../../../utils/train.ts';

const git = (cwd: string, ...args: string[]) =>
  execFileSync(
    'git',
    ['-c', 'user.name=tf', '-c', 'user.email=tf@example.com', ...args],
    { cwd, encoding: 'utf8' },
  ).trim();

const readJson = (file: string): Record<string, unknown> =>
  existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};

const scheduledState = (cwd: string) =>
  path.join(cwd, '.worktrees/agent-nightly/.state/scheduled/agent.json');

const status = (page: Page) => page.locator('header.status-bar .status-row');
const popover = (page: Page) => page.locator('header.status-bar .pane-popover');
const toasts = (page: Page) => page.locator('.mod-pane .toast');

// From now on the loop answers the page with an error at `to`.
const refuse = (page: Page, to: string) =>
  page.route(`**/api/${to}*`, route =>
    route.fulfill({ status: 500, json: { error: 'refused for the spec' } }),
  );

/** One scheduled agent ran already and is due again far from now. No issue is open for tf to start by itself. */
describe("The mod tab's status row", () => {
  const tab = modTab({}, 'header.status-bar .status-row .emoji:text("🟢")', {
    prepare: cwd => {
      mkdirSync(path.join(cwd, 'agents/nightly'), { recursive: true });
      writeFileSync(
        path.join(cwd, 'agents/nightly/agent.json'),
        JSON.stringify({ name: 'nightly', cron: '0 3 * * *' }),
      );
      writeFileSync(path.join(cwd, 'agents/nightly/system.md'), '# nightly\n');
      mkdirSync(path.dirname(scheduledState(cwd)), { recursive: true });
      writeFileSync(
        scheduledState(cwd),
        JSON.stringify({
          state: 'complete',
          tries: 1,
          due: '2099-12-01T03:00:00.000Z',
        }),
      );
      git(cwd, 'add', 'agents');
      git(cwd, 'commit', '-q', '-m', 'agents');
      git(cwd, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
      return git(cwd, 'rev-parse', 'HEAD');
    },
  });

  /** Each tab names itself in the URL, so a link to one and the browser's back button both work (#2182, #2866, #3238). */
  test('The tabs sit in one order, and the one marked open is the one in the URL', async () => {
    const { page } = tab();
    const tabs = page.getByRole('navigation', { name: 'tabs' });
    const open = tabs.locator('a[aria-current="page"]');
    expect(await tabs.getByRole('link').allTextContents()).toEqual([
      'mod',
      'review',
      'files',
      'trains',
      'system',
    ]);
    expect(await open.textContent()).toBe('mod');
    await tabs.getByRole('link', { name: 'system' }).click();
    await page.locator('#system').waitFor();
    expect(await open.textContent()).toBe('system');
    expect((await addressOf(page)).pathname).toBe('/system/');
    expect(await page.locator('.mod-pane').isVisible()).toBe(false);
  });

  /** The status has been pressed. */
  describe("The status's menu", () => {
    const items = () => popover(tab().page).getByRole('button');
    beforeEach(async () => {
      const { page } = tab();
      await status(page).locator('[data-action="status"]').click();
      await items().waitFor();
    }, 60_000);

    /** Opening it starts nothing, so Kevin can look and leave (#2109). */
    test('It has one item, and Escape closes it', async () => {
      const { page } = tab();
      expect(await items().allTextContents()).toEqual(['trigger plain run']);
      await page.keyboard.press('Escape');
      await popover(page).waitFor({ state: 'hidden' });
    });

    /** A run on main is one press away, and the menu goes once it is asked for (#2109). */
    test('Its item starts a plain run, and a toast says so for a while', async () => {
      const { page, github } = tab();
      await page.clock.install();
      await items().click();
      await toasts(page).waitFor();
      expect(await toasts(page).textContent()).toBe(
        'tf: started a plain run on main',
      );
      expect(await popover(page).isVisible()).toBe(false);
      const runs = (await github.requests()).filter(({ absoluteUrl }) =>
        absoluteUrl.endsWith('/actions/workflows/tests.yml/dispatches'),
      );
      expect(runs.map(({ body }) => JSON.parse(body).inputs.kind)).toEqual([
        'plain',
      ]);
      await page.clock.fastForward(6000);
      await toasts(page).waitFor({ state: 'detached' });
    });

    /** GitHub's words can name a private repository, so the page gets tf's own (#849, #2109). */
    test("A run that can't start says so, without the reason", async () => {
      const { page } = tab();
      await refuse(page, 'dispatch');
      await items().click();
      await toasts(page).waitFor();
      expect(await toasts(page).textContent()).toBe(
        "tf: couldn't start a plain run",
      );
    });
  });

  /** Kevin turns tf up and down from here, and the choice has to outlive the page (#2108). */
  test('Settings lists auto-pickup as a switch, and saves it', async () => {
    const { page, cwd } = tab();
    await status(page).getByRole('button', { name: 'settings' }).click();
    const autoPickup = popover(page).getByRole('switch', {
      name: 'auto-pickup',
    });
    expect(await autoPickup.getAttribute('aria-checked')).toBe('false');
    await autoPickup.click();
    await popover(page)
      .getByRole('switch', { name: 'auto-pickup', checked: true })
      .waitFor();
    expect(
      readJson(path.join(cwd, '.twilightfactory/state.json'))['auto-pickup'],
    ).toBe(true);
  });

  /** An agent run costs money, so a press asks first. The loop starts the agent once its due time is gone (#2108). */
  test('The robot lists the scheduled agents, and runs one now once Kevin agrees', async () => {
    const { page, cwd } = tab();
    await status(page)
      .getByRole('button', { name: 'scheduled agents' })
      .click();
    const row = popover(page).locator('.scheduled-agent');
    expect(await row.locator('.name').textContent()).toBe('nightly');
    expect(await row.locator('.next').textContent()).toMatch(
      /^\d{4}-\d{2}-\d{2} 03:00 UTC$/,
    );
    const asked: string[] = [];
    page.on('dialog', dialog => {
      asked.push(dialog.message());
      void dialog.accept();
    });
    await row.click();
    await toasts(page).getByText("nightly runs on tf's next tick").waitFor();
    expect(asked).toEqual(['Run nightly now?']);
    expect(readJson(scheduledState(cwd)).due).not.toBe(
      '2099-12-01T03:00:00.000Z',
    );
  });

  /** Kevin agreed to a run, so without a word he would wait for one that never comes (#2108). */
  test("A scheduled agent that can't run says why", async () => {
    const { page } = tab();
    await refuse(page, 'agents/run');
    page.on('dialog', dialog => void dialog.accept());
    await status(page)
      .getByRole('button', { name: 'scheduled agents' })
      .click();
    await popover(page).locator('.scheduled-agent').click();
    await toasts(page)
      .getByText('tf: nightly not started: refused for the spec')
      .waitFor();
  });
});

/** Tests run on main, 412 of 840 done, and two have failed. Nobody has scheduled an agent. */
describe('The status row while tests run on main', () => {
  const tab = modTab(
    sha => ({
      'runs/2.json': mainRun(2, sha, {
        status: 'in_progress',
        conclusion: null,
        createdAt: '2026-12-15T00:00:00Z',
        startedAt: '2026-12-15T00:00:00Z',
      }),
      [`check-runs/${sha}.json`]: {
        sha,
        checkRuns: [
          {
            id: 1,
            name: 'tests progress',
            title: '412/840',
            summary: 'It opens the menu\nIt shows help',
          },
        ],
      },
    }),
    'header.status-bar .status-row .count',
  );

  /** Kevin sees that something broke, and what, before the run ends (#1027). */
  test('It says how far the run is, how many failed, and the first of them', async () => {
    const { page } = tab();
    expect(await status(page).locator('.state-cell').textContent()).toContain(
      '▰▰▰▱▱▱▱▱ 412/840 · 2 failed It opens the menu',
    );
  });

  /** An empty popover would look broken (#2108), and the button that opened it is the nearest way to shut it (#2117). */
  test('The robot says there are no scheduled agents, and pressing it again shuts that', async () => {
    const { page } = tab();
    const robot = status(page).getByRole('button', {
      name: 'scheduled agents',
    });
    await robot.click();
    await popover(page)
      .getByText('No scheduled agents.', { exact: true })
      .waitFor();
    await robot.click();
    await popover(page).waitFor({ state: 'hidden' });
  });

  /** Empty settings and settings tf couldn't read are two things, so the popover says which (#2108). */
  test("The gear says so when the settings can't be read", async () => {
    const { page } = tab();
    await refuse(page, 'settings');
    await status(page).getByRole('button', { name: 'settings' }).click();
    await popover(page).getByText('tf refused for the spec').waitFor();
  });
});

/** Main tracks a remote that goes away, and a pull request that merges makes tf pull main again. */
describe('What tf says while the mod tab is open', () => {
  const tab = modTab(
    openIssue(6, 'Nobody yet'),
    '.mod-pane .issue-row[data-number="6"]',
    {
      prepare: cwd => {
        git(cwd, 'remote', 'add', 'copy', cwd);
        git(cwd, 'config', 'branch.main.remote', 'copy');
        git(cwd, 'config', 'branch.main.merge', 'refs/heads/main');
        return git(cwd, 'rev-parse', 'HEAD');
      },
    },
  );

  /** Git's words can name a private repository or a path, so the page gets tf's own (#849, #2109). */
  test("A failed pull is a toast in tf's words, with none of git's", async () => {
    const { page, cwd, sha, seed } = tab();
    git(cwd, 'remote', 'set-url', 'copy', '/tmp/GIT_SAYS_THIS');
    await seed({
      'pull-requests/44.json': openPull(repo, 44, 'merged', sha, {
        state: 'merged',
        closedAt: '2026-12-14T02:00:00Z',
        mergedAt: '2026-12-14T02:00:00Z',
      }),
    });
    await toasts(page).waitFor();
    expect(await toasts(page).allTextContents()).toEqual([
      'tf: did not pull main',
    ]);
    expect(await page.locator('body').textContent()).not.toContain(
      'GIT_SAYS_THIS',
    );
  });
});
