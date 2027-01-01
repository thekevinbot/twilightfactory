/**
 * The review site offers its actions and reads as tools to an agent in the browser, through WebMCP, so an agent Kevin
 * chats with can work the page for him (#3248). Chromium has no WebMCP yet, so these put a stand-in on the page that
 * keeps each tool it is given, and call the tools as an agent would.
 */
import type { Page } from 'playwright-core';
import { beforeEach, describe, expect, test } from 'vitest';
import { addressOf, openPage } from '../../../utils/browser.ts';
import { openIssue } from '../../../utils/claude.ts';
import { reviewSite } from '../../../utils/mod-tab.ts';
import { cardOf, landFlags } from '../../../utils/review-tab.ts';
import { agentsOnMain } from '../../../utils/scheduled.ts';
import { SOON_MS, timeLeft } from '../../../utils/until.ts';

interface Tool {
  name: string;
  description: string;
  inputSchema: { type: string };
  execute: (input: unknown) => Promise<{
    content: { text: string }[];
    isError: boolean;
  }>;
}
type WithTools = typeof globalThis & { tools: Tool[] };

const site = reviewSite(
  {
    ...openIssue(7, 'Not started'),
    ...openIssue(6, 'Nobody yet'),
  },
  {
    prepare: cwd => {
      agentsOnMain({ nightly: { cron: '0 3 * * *', active: false } })(cwd);
      landFlags(cwd, {
        one: { level: 0, comment: 'The first.' },
        two: { level: 1, comment: 'The second.' },
      });
    },
  },
);

const registerEach = () => {
  const tools: Tool[] = [];
  Object.assign(globalThis, { tools });
  Object.defineProperty(navigator, 'modelContext', {
    value: {
      registerTool: (tool: Tool) => {
        tools.push(tool);
      },
    },
  });
};
const provideAll = () => {
  const tools: Tool[] = [];
  Object.assign(globalThis, { tools });
  Object.defineProperty(navigator, 'modelContext', {
    value: {
      provideContext: (context: { tools: Tool[] }) => {
        tools.push(...context.tools);
      },
    },
  });
};

let page: Page;
const openWith = async (context: () => void) => {
  ({ page } = await openPage(new URL('mod/', site().url).href, opening =>
    opening.addInitScript(context),
  ));
  await page.locator('.issue-row[data-number="6"]').waitFor({
    timeout: 20_000,
  });
  await page.waitForFunction(() => (globalThis as WithTools).tools.length > 0);
  page.setDefaultTimeout(SOON_MS);
};

const call = async (name: string, input: object = {}) => {
  const answer = await page.evaluate(
    ([tool, given]) =>
      (globalThis as WithTools).tools
        .find(each => each.name === tool)
        ?.execute(given),
    [name, input] as const,
  );
  return {
    refused: answer?.isError,
    body: JSON.parse(answer?.content[0]?.text ?? 'null'),
  };
};

/** Kevin: "let's make the review site web-mcp so that when I'm chatting, an agent can manipulate it for me." */
describe("The review site's tools", () => {
  beforeEach(() => openWith(registerEach), 60_000);

  /** An agent picks a tool by its name and description, and learns from its schema what to pass (#3248). */
  test('There is one for each thing the site shows or does, each described', async () => {
    const tools = await page.evaluate(() =>
      (globalThis as WithTools).tools.map(
        ({ name, description, inputSchema }) => ({
          name,
          described: description.length > 0 && inputSchema.type === 'object',
        }),
      ),
    );
    expect(tools.map(({ name }) => name).sort()).toEqual([
      'change_setting',
      'close_issue',
      'file_issue_from_flag',
      'list_review_flags',
      'list_scheduled_agents',
      'mark_reviewed',
      'open_issue',
      'open_tab',
      'read_analytics',
      'read_issue',
      'read_pane',
      'read_settings',
      'read_system',
      'release',
      'run_scheduled_agent',
      'show_review_flag',
      'start_agent',
      'start_main_run',
      'start_train',
    ]);
    expect(tools.filter(({ described }) => !described)).toEqual([]);
  });

  /** An agent answers Kevin from what the page shows, whichever tab it is on (#3248). */
  test('Each read answers with what the site shows', async () => {
    const answers: Record<string, unknown> = {};
    for (const [name, input] of [
      ['read_pane', {}],
      ['read_issue', { number: 6 }],
      ['read_settings', {}],
      ['list_scheduled_agents', {}],
      ['list_review_flags', {}],
      ['read_system', {}],
      ['read_analytics', {}],
    ] as const) {
      answers[name] = await call(name, input);
    }
    expect(answers).toMatchObject({
      read_pane: {
        refused: false,
        body: {
          state: {
            issues: [
              { number: 7, title: 'Not started' },
              { number: 6, title: 'Nobody yet' },
            ],
          },
        },
      },
      read_issue: {
        refused: false,
        body: { number: 6, title: 'Nobody yet' },
      },
      read_settings: { refused: false, body: { 'auto-pickup': false } },
      list_scheduled_agents: {
        refused: false,
        body: { agents: [{ name: 'nightly', active: false }] },
      },
      list_review_flags: {
        refused: false,
        body: [{ hash: 'one' }, { hash: 'two' }],
      },
      read_system: {
        refused: false,
        body: { counts: { issues: { UNCLAIMED: 2 } } },
      },
      read_analytics: {
        refused: false,
        body: { filed: [{ source: 'thekevinbot' }, { source: 'thekevinbot' }] },
      },
    });
  });

  /** A write does what the button does, on GitHub (#3248). */
  test('close_issue closes the issue on GitHub', async () => {
    expect((await call('close_issue', { number: 6 })).refused).toBe(false);
    await expect
      .poll(() => site().github.writes(), { timeout: timeLeft() })
      .toContain('PATCH https://api.github.com/repos/acme/widgets/issues/6');
  });

  /** Each asks the site what its button asks, and each button's own spec follows it from there (#3248). */
  test('Each write sends what its button sends', async () => {
    const sent: string[] = [];
    await page.route('**/api/**', route => {
      const asked = route.request();
      if (asked.method() !== 'POST') {
        return route.fallback();
      }
      const { pathname, search } = new URL(asked.url());
      sent.push(`${pathname}${search} ${asked.postData() ?? ''}`.trim());
      return route.fulfill({ json: { message: 'done' } });
    });
    for (const [name, input] of [
      ['start_train', {}],
      ['start_train', { pullRequests: [12, 14] }],
      ['close_issue', { number: 6, pullRequests: [13] }],
      ['mark_reviewed', { hashes: ['one'] }],
      ['mark_reviewed', { hashes: ['one', 'two'] }],
      ['file_issue_from_flag', { hash: 'one', text: 'Do it otherwise.' }],
      ['release', { sha: 'abc' }],
      ['start_main_run', {}],
      ['change_setting', { key: 'auto-pickup', value: true }],
      ['run_scheduled_agent', { name: 'nightly' }],
    ] as const) {
      expect(await call(name, input)).toEqual({
        refused: false,
        body: { message: 'done' },
      });
    }
    expect(sent).toEqual([
      '/api/train/start',
      '/api/train/start?pulls=12,14',
      '/api/issues/6/close?pullRequests=13',
      '/api/reviews/one/reviewed',
      '/api/reviews/reviewed?hashes=one,two',
      '/api/reviews/one/issue {"text":"Do it otherwise."}',
      '/api/release?sha=abc',
      '/api/dispatch?kind=plain',
      '/api/settings?key=auto-pickup&value=true',
      '/api/agents/run?name=nightly',
    ]);
  });

  /** An agent has to know when nothing happened, or it tells Kevin that it did (#3248). */
  test('A refused call says so', async () => {
    await site().github.refuseLabels(7);
    const { refused, body } = await call('start_agent', { number: 7 });
    expect(refused).toBe(true);
    expect(body.error).toBeTruthy();
  });

  /** An agent can bring up what it is talking about (#3248). */
  test('open_tab and open_issue move the page', async () => {
    await call('open_tab', { tab: 'system' });
    await page.locator('#system').waitFor();
    expect((await addressOf(page)).pathname).toBe('/system/');
    await call('open_issue', { number: 6 });
    await page.locator('.mod-pane').getByText('Nobody yet').waitFor();
    expect((await addressOf(page)).pathname).toBe('/mod/');
  });

  /** Kevin sees the flag an agent is talking about (#3248). */
  test('show_review_flag shows its card', async () => {
    await call('show_review_flag', { hash: 'two' });
    await cardOf(page).getByText('The second.').waitFor();
    expect(await addressOf(page)).toMatchObject({
      pathname: '/',
      hash: '#two',
    });
  });

  /** The page stays where it is, and the agent hears that there is no such tab (#3248). */
  test('open_tab refuses a tab there is not', async () => {
    expect(await call('open_tab', { tab: 'home' })).toEqual({
      refused: true,
      body: { error: 'no tab home' },
    });
    expect((await addressOf(page)).pathname).toBe('/mod/');
  });
});

/** WebMCP is a draft, and some browsers take the tools all at once rather than one by one (#3248). */
describe('In a browser that takes the tools at once', () => {
  beforeEach(() => openWith(provideAll), 60_000);

  /** They are the same tools. */
  test('The site gives them all, and they answer', async () => {
    const { refused, body } = await call('read_issue', { number: 6 });
    expect(refused).toBe(false);
    expect(body).toMatchObject({ number: 6, title: 'Nobody yet' });
  });
});
