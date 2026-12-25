/**
 * The first subagent of a session shows in the review chat as it starts (#2641, #3396). Claude Code makes the folder its
 * subagents are kept in only then, inside a session folder that is there already, and tf used to see it only when it
 * next looked by itself, up to a second later.
 */
import type { Page } from 'playwright-core';
import { beforeEach, test } from 'vitest';
import { chatOf, sharedChat } from '../../../utils/chat-site.ts';
import { timeLeft } from '../../../utils/until.ts';

const { open, session } = sharedChat();

let page: Page;
beforeEach(async () => {
  page = await open('Watch the trains.');
}, 60_000);

/** Kevin watches the page while his session starts its first agent of the day (#3396). */
test("A session's first agent is listed at once", async () => {
  session().subagent('a1', 'issue #9', 'Found the bug.');
  await chatOf(page)
    .getByRole('list', { name: 'agents' })
    .getByText('issue #9')
    .waitFor({ timeout: timeLeft() });
});
