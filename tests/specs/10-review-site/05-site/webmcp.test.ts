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

const site = reviewSite({
  ...openIssue(7, 'Not started'),
  ...openIssue(6, 'Nobody yet'),
});

let page: Page;
beforeEach(async () => {
  ({ page } = await openPage(new URL('mod/', site().url).href, opening =>
    opening.addInitScript(() => {
      const tools: Tool[] = [];
      Object.assign(globalThis, { tools });
      Object.defineProperty(navigator, 'modelContext', {
        value: {
          registerTool: (tool: Tool) => {
            tools.push(tool);
          },
        },
      });
    }),
  ));
  await page.locator('.issue-row[data-number="6"]').waitFor({
    timeout: 20_000,
  });
  await page.waitForFunction(() => (globalThis as WithTools).tools.length > 0);
  page.setDefaultTimeout(SOON_MS);
}, 60_000);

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

  /** An agent answers Kevin from what the page shows (#3248). */
  test('A read answers with what the page shows', async () => {
    const { refused, body } = await call('read_pane');
    expect(refused).toBe(false);
    expect(body.state.issues).toMatchObject([
      { number: 7, title: 'Not started' },
      { number: 6, title: 'Nobody yet' },
    ]);
  });

  /** A write does what the button does, on GitHub (#3248). */
  test('close_issue closes the issue on GitHub', async () => {
    expect((await call('close_issue', { number: 6 })).refused).toBe(false);
    await expect
      .poll(() => site().github.writes(), { timeout: timeLeft() })
      .toContain('PATCH https://api.github.com/repos/acme/widgets/issues/6');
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
});
