import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Locator, Page } from 'playwright-core';
import { beforeAll } from 'vitest';
import { openPage, ready } from './browser.ts';
import { chatSession } from './chat-session.ts';
import { sharedLoop } from './warm-loop.ts';
import { serveWebPane } from './web-pane.ts';
import { whenDone } from './when-done.ts';

// Review flags on origin/main, by their comment and level.
const flag = (cwd: string, flags: Record<string, number>) => {
  for (const [index, [comment, level]] of Object.entries(flags).entries()) {
    const dir = path.join(cwd, '.tf/review', `aaaa000${index}`);
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      path.join(dir, 'comment.toml'),
      `target = "pr"\nlevel = ${level}\ncomment = ${JSON.stringify(comment)}\nsource = "issue #1628"\n`,
    );
  }
  const git = (...args: string[]) =>
    execFileSync(
      'git',
      ['-c', 'user.name=tf', '-c', 'user.email=tf@example.com', ...args],
      { cwd },
    );
  git('add', '.tf');
  git('commit', '-q', '-m', 'flags');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
};

export const chatOf = (page: Page) =>
  page.getByRole('complementary', { name: 'chat' });

// One loop, review site and Claude Code session for every test in the file. The session opens with `opening`.
export const sharedChat = (
  opening?: string,
  flags: Record<string, number> = { 'Changes a machine.': 0 },
) => {
  const tf = sharedLoop('acme/widgets', async ({ cwd, seed }) => {
    flag(cwd, flags);
    await seed();
  });
  let shared: { session: ReturnType<typeof chatSession>; url: string };
  beforeAll(async () => {
    const { cwd, env } = tf();
    const site = await serveWebPane({ cwd, env });
    whenDone(site.stop);
    shared = { session: chatSession(cwd, env, opening), url: site.url };
  }, 60_000);
  return {
    tf,
    session: () => shared.session,
    url: () => shared.url,
    // A page in a browser that never saw the site, open at `address` with the session's turn `latest` showing.
    open: async (latest: string, address = '/') => {
      const { page } = await openPage(new URL(address, shared.url).href);
      await ready(page, chatOf(page).getByText(latest, { exact: true }));
      return page;
    },
  };
};

export const boxOf = async (locator: Locator) => {
  const box = await locator.boundingBox();
  if (!box) {
    throw new Error(`${locator} is not drawn`);
  }
  return box;
};

// What a drop or a paste of a PNG named shot.png carries, its bytes given in base64.
const carrying = (page: Page, png: string) =>
  page.evaluateHandle(base64 => {
    const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
    const transfer = new DataTransfer();
    transfer.items.add(new File([bytes], 'shot.png', { type: 'image/png' }));
    return transfer;
  }, png);

// Drops the image in `png` on the prompt box.
export const dropImage = async (page: Page, png: string) => {
  const files = await carrying(page, png);
  const box = chatOf(page).getByRole('textbox');
  await box.dispatchEvent('dragover', { dataTransfer: files });
  await box.dispatchEvent('drop', { dataTransfer: files });
};

// Pastes the image in `png` into the chat's box. Playwright's own dispatchEvent makes a paste with an empty clipboard.
export const pasteImage = async (page: Page, png: string) => {
  const files = await carrying(page, png);
  await chatOf(page)
    .getByRole('textbox')
    .evaluate((box, clipboardData) => {
      box.dispatchEvent(
        new ClipboardEvent('paste', { clipboardData, cancelable: true }),
      );
    }, files);
};

// Drags `handle` to `x` with the mouse.
export const dragTo = async (page: Page, handle: Locator, x: number) => {
  const box = await boxOf(handle);
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width / 2, y);
  await page.mouse.down();
  await page.mouse.move(x, y, { steps: 4 });
  await page.mouse.up();
};

// How far the chat's log is scrolled up from its end.
export const fromBottom = (log: Locator) =>
  log.evaluate(
    element => element.scrollHeight - element.scrollTop - element.clientHeight,
  );
