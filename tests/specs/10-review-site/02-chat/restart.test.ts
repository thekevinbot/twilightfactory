/**
 * Kevin keeps the review site open all day while tf's loop restarts under it, sometimes with another GitHub token
 * (#2578). The open page must pick the session up again by itself, without a reload (#2265). The page is open here as
 * the loop dies and another starts.
 */
import type { Page } from 'playwright-core';
import { beforeAll, expect, test } from 'vitest';
import { chatOf, sharedChat } from '../../../utils/chat-site.ts';
import { idleGitHub } from '../../../utils/github.ts';
import { runLoop } from '../../../utils/loop.ts';
import { whenDone } from '../../../utils/when-done.ts';
import { timeLeft } from '../../../utils/until.ts';

// How soon the page asks again.
const RETRY_MS = 1000;
// Longer than a browser waits by itself, so a page that asks late fails its test and not the hook.
const LATE = { timeout: 10_000 };

const { open, session, tf } = sharedChat();

let page: Page;
let retried = Number.POSITIVE_INFINITY;
beforeAll(async () => {
  page = await open('Watch the trains.');
  const { cwd, sha, env, stop } = tf();
  const streams = (at: string) => new URL(at).pathname.endsWith('/chat/stream');
  const again = page.waitForRequest(request => streams(request.url()), LATE);
  const refused = page.waitForResponse(
    answer => streams(answer.url()) && answer.status() === 503,
    LATE,
  );
  const stopped = Date.now();
  await stop();
  await again;
  retried = Date.now() - stopped;
  await refused;

  const github = await idleGitHub('acme/widgets', sha);
  const answered = page.waitForResponse(
    answer => streams(answer.url()) && answer.status() === 200,
    { timeout: 15_000 },
  );
  const loop = await runLoop(cwd, {
    ...env,
    ...github.env,
    XDG_RUNTIME_DIR: env.XDG_RUNTIME_DIR ?? '',
  });
  whenDone(async () => {
    loop.stop();
    await github.stop();
  });
  await answered;
}, 60_000);

/** A browser waits 3 s by default (#2754). */
test('The page asks for the chat again within a second of the loop stopping', () => {
  expect(retried).toBeLessThan(RETRY_MS);
});

/** The turns he had stay, and the session's next one joins them. */
test('A turn added after the restart shows', async () => {
  session().say('assistant', 'Back again.');
  await chatOf(page).getByText('Back again.').waitFor();
  expect(await chatOf(page).getByText('Watch the trains.').count()).toBe(1);
});

/** The restarted loop took another token, which once cost the page its right to send. */
test('A message sent after the restart reaches the session', async () => {
  await chatOf(page).getByRole('textbox').fill('After the restart.');
  await chatOf(page).getByRole('button', { name: 'Send' }).click();
  await expect
    .poll(session().sent, { timeout: timeLeft() })
    .toEqual(['After the restart.']);
});
