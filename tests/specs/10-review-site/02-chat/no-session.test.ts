/**
 * Kevin has the review site open while no Claude Code session runs tf's mod, as between closing one session and opening
 * the next. A message then has nowhere to go. The chat says so and gives him back what he wrote (#2172, #3396).
 */
import type { Page } from 'playwright-core';
import { beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { openPage } from '../../../utils/browser.ts';
import { chatOf, dropImage } from '../../../utils/chat-site.ts';
import { SOON_MS } from '../../../utils/until.ts';
import { sharedLoop } from '../../../utils/warm-loop.ts';
import { serveWebPane } from '../../../utils/web-pane.ts';
import { whenDone } from '../../../utils/when-done.ts';

const HOOK_MS = 60_000;
const NO_SESSION = 'No Claude Code session runs tf here.';
const PNG = Buffer.from('a screenshot').toString('base64');

const tf = sharedLoop('acme/widgets', ({ seed }) => seed());
let url = '';
beforeAll(async () => {
  const { cwd, env } = tf();
  const site = await serveWebPane({ cwd, env });
  whenDone(site.stop);
  ({ url } = site);
}, HOOK_MS);

/** He presses Enter on a message in a chat with no session behind it. */
describe('A message with no session to take it', () => {
  let page: Page;
  beforeEach(async () => {
    ({ page } = await openPage(url));
    await page.getByText('No review files in').waitFor();
    page.setDefaultTimeout(SOON_MS);
  }, HOOK_MS);

  /** The box once emptied before the send failed, so a long message was gone (#3396). */
  test('goes back in the prompt box, and the chat says why', async () => {
    const box = chatOf(page).getByRole('textbox');
    await box.fill('Why did the train split?');
    await box.press('Enter');
    await chatOf(page).getByText(NO_SESSION).waitFor();
    expect(await box.inputValue()).toBe('Why did the train split?');
  });

  /** A screenshot takes longer to make again than a line of text. */
  test('keeps the image dropped on it', async () => {
    await dropImage(page, PNG);
    const attached = chatOf(page).getByText('[Image #1 shot.png]');
    await attached.waitFor();
    await chatOf(page).getByRole('textbox').press('Enter');
    await chatOf(page).getByText(NO_SESSION).waitFor();
    expect(await attached.isVisible()).toBe(true);
  });

  /** He may go on typing before the answer is back. That comes after what he tried to send. */
  test('goes ahead of what he typed since', async () => {
    const answer = Promise.withResolvers<undefined>();
    await page.route('**/api/chat', async route => {
      await answer.promise;
      await route.continue();
    });
    const box = chatOf(page).getByRole('textbox');
    await box.fill('Why did the train split?');
    await box.press('Enter');
    await box.pressSequentially('And when?');
    answer.resolve(undefined);
    await chatOf(page).getByText(NO_SESSION).waitFor();
    expect(await box.inputValue()).toBe('Why did the train split?\nAnd when?');
  });
});
