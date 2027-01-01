/**
 * The chat lists the session's running subagents as Claude Code's terminal does (#2641), and an agent dragged out of
 * the list gets a pane of its own (#2923). Each test has a new agent, as Claude Code writes one beside the transcript.
 */
import type { Locator, Page } from 'playwright-core';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { boxOf, chatOf, dragTo, sharedChat } from '../../../utils/chat-site.ts';
import { timeLeft } from '../../../utils/until.ts';

const HOOK_MS = 60_000;
const FOUND = 'Found the bug.';

const { open, session } = sharedChat();

let page: Page;
let entry: Locator;
let agent: ReturnType<ReturnType<typeof session>['subagent']>;
let started = 0;
beforeEach(async () => {
  started += 1;
  agent = session().subagent(`a${started}`, 'issue #9', FOUND);
  page = await open('Watch the trains.');
  entry = chatOf(page)
    .getByRole('list', { name: 'agents' })
    .getByRole('listitem')
    .filter({ hasText: 'issue #9' });
  await entry.waitFor();
}, HOOK_MS);
afterEach(() => agent.finish());

const button = () => entry.getByRole('button', { name: /issue #9/ });

/** What it is doing now, as it moves on, until Claude Code marks it finished. */
test("A running agent is listed with what it is doing, and leaves when it's done", async () => {
  agent.runs('Run the red spec');
  await expect
    .poll(() => entry.textContent(), { timeout: timeLeft() })
    .toContain('Run the red spec');
  agent.runs('Typecheck the package');
  await expect
    .poll(() => entry.textContent(), { timeout: timeLeft() })
    .toContain('Typecheck the package');
  agent.finish();
  await entry.waitFor({ state: 'detached' });
});

/** Its line says only the latest step, so its messages are a click away. */
test('Clicking an agent opens its messages', async () => {
  agent.runs('Run the red spec');
  await expect
    .poll(() => entry.textContent(), { timeout: timeLeft() })
    .not.toContain(FOUND);
  await button().click();
  await entry.getByText(FOUND).waitFor();
});

const paneOf = () =>
  page.getByRole('region', { name: 'issue #9', exact: true });
const dragOut = async () => {
  const chat = await boxOf(chatOf(page));
  await dragTo(page, button(), chat.x + chat.width + 200);
  await paneOf().getByText(FOUND).waitFor();
};

/** The pane takes the agent's place in the list, and follows it. */
test('An agent dragged out of the list gets a pane', async () => {
  await dragOut();
  expect(await entry.count()).toBe(0);
  agent.says('Fixed the bug.');
  await paneOf().getByText('Fixed the bug.').waitFor();
});

/** The agent has been dragged out of the list. */
describe("An agent's pane", () => {
  beforeEach(dragOut, HOOK_MS);

  /** It sits beside the chat, as wide as Kevin likes, until he is done with it. */
  test('It can be resized, and collapsing it puts the agent back', async () => {
    const { x } = await boxOf(paneOf());
    await dragTo(
      page,
      page.getByRole('separator', { name: 'Resize issue #9' }),
      x + 500,
    );
    expect(Math.abs((await boxOf(paneOf())).width - 500)).toBeLessThan(12);

    await paneOf().getByRole('button', { name: 'Collapse issue #9' }).click();
    await paneOf().waitFor({ state: 'detached' });
    await entry.waitFor();
  });
});
