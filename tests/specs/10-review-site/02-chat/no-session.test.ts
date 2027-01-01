/**
 * Kevin has the review site open while no Claude Code session runs tf's mod, as between closing one session and opening
 * the next. A message then has nowhere to go. The chat says so and gives him back what he wrote (#2172, #3396). The same
 * goes for a message the site's server fails to pass on.
 */
import type { Page } from 'playwright-core';
import { beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { openPage, ready } from '../../../utils/browser.ts';
import { chatOf, dropImage, pasteImage } from '../../../utils/chat-site.ts';
import { sharedLoop } from '../../../utils/warm-loop.ts';
import { serveWebPane } from '../../../utils/web-pane.ts';
import { whenDone } from '../../../utils/when-done.ts';

const HOOK_MS = 60_000;
const NO_SESSION = 'No Claude Code session runs tf here.';
const MESSAGE = 'Why did the train split?';
const PNG = Buffer.from('a screenshot').toString('base64');

const tf = sharedLoop('acme/widgets', ({ seed }) => seed());
let url = '';
beforeAll(async () => {
  const { cwd, env } = tf();
  const site = await serveWebPane({ cwd, env });
  whenDone(site.stop);
  ({ url } = site);
}, HOOK_MS);

let page: Page;
beforeEach(async () => {
  ({ page } = await openPage(url));
  await ready(page, page.getByText('No review files in'));
}, HOOK_MS);

/** He presses Enter on a message in a chat with no session behind it. */
describe('A message with no session to take it', () => {
  /** The box once emptied before the send failed, so a long message was gone (#3396). */
  test('goes back in the prompt box, and the chat says why', async () => {
    const box = chatOf(page).getByRole('textbox');
    await box.fill(MESSAGE);
    await box.press('Enter');
    await chatOf(page).getByText(NO_SESSION).waitFor();
    expect(await box.inputValue()).toBe(MESSAGE);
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

  /** A screenshot tool often puts its image on the clipboard only (#2579). */
  test('keeps the image pasted on it', async () => {
    await pasteImage(page, PNG);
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
    await box.fill(MESSAGE);
    await box.press('Enter');
    await box.pressSequentially('And when?');
    answer.resolve(undefined);
    await chatOf(page).getByText(NO_SESSION).waitFor();
    expect(await box.inputValue()).toBe(`${MESSAGE}\nAnd when?`);
  });
});

/** The site's server itself fails: it was rebuilt or ended a moment ago, or it broke without a word on why. */
describe('A message the server never passed on', () => {
  const sent = async () => {
    const box = chatOf(page).getByRole('textbox');
    await box.fill(MESSAGE);
    await box.press('Enter');
    return box;
  };

  /** The tab outlives the server, so a message can go to one that is gone (#3221). */
  test('comes back when the server is gone, and the chat says so', async () => {
    await page.route('**/api/chat', route => route.abort());
    const box = await sent();
    await chatOf(page)
      .getByText("The review site's server did not answer.")
      .waitFor();
    expect(await box.inputValue()).toBe(MESSAGE);
  });

  /** With no reason given, the status is all there is to go on. */
  test('comes back when the server gives no reason, and the chat says the status', async () => {
    await page.route('**/api/chat', route =>
      route.fulfill({ status: 502, body: 'Bad gateway' }),
    );
    const box = await sent();
    await chatOf(page).getByText('Sending failed: HTTP 502.').waitFor();
    expect(await box.inputValue()).toBe(MESSAGE);
  });
});
