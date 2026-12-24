/** The review site's chat, which is the Claude Code session Kevin has open on this machine (#2172). */
import type { Locator } from 'playwright-core';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { openPage } from '../../../utils/browser.ts';
import { claudePool, shown } from '../../../utils/claude-pool.ts';
import { answerModel } from '../../../utils/model.ts';
import { serveWebPane } from '../../../utils/web-pane.ts';

const HOOK_MS = 60_000;

/** The review page is open in a browser while Claude Code runs in a terminal, in the same checkout. */
describe("The review site's chat", () => {
  const claude = claudePool({ tests: 2, modelDelayMs: 0 });
  let chat: Locator;
  let site: Awaited<ReturnType<typeof serveWebPane>>;

  beforeEach(async () => {
    const { cwd, env, github } = claude();
    await answerModel(github.token, { has: 'Hello from' }, 'Heard you.');
    site = await serveWebPane({ cwd, env });
    const { page } = await openPage(site.url);
    chat = page.getByRole('complementary', { name: 'chat' });
    await chat.getByRole('textbox').waitFor();
  }, HOOK_MS);
  afterEach(() => site.stop());

  /** The page follows the session as it goes, so Kevin can read the chat from his phone without a reload. */
  test('shows what is said in the terminal', async () => {
    claude().term.submit('Hello from the terminal');
    await chat
      .locator('.message.user', { hasText: 'Hello from the terminal' })
      .waitFor();
    await chat
      .locator('.message.assistant', { hasText: 'Heard you.' })
      .waitFor();
  });

  /** A message from the page is Kevin's own turn in that session, not one to a second Claude. */
  test('sends what Kevin writes into the terminal', async () => {
    const box = chat.getByRole('textbox');
    await box.fill('Hello from the browser');
    await box.press('Enter');
    await shown(claude().term.getByText('Hello from the browser'));
    await chat
      .locator('.message.user', { hasText: 'Hello from the browser' })
      .waitFor();
    expect(await box.inputValue()).toBe('');
  });
});
