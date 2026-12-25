/**
 * Where the chat sits on the review site: a column on the left like Claude Code's (#2100, #2314), whose border Kevin
 * drags to any width and shut at either edge (#2174). A Claude Code session runs, and one flag is wider than the page.
 */
import type { Page } from 'playwright-core';
import { beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { calm } from '../../../utils/browser.ts';
import { boxOf, chatOf, dragTo, sharedChat } from '../../../utils/chat-site.ts';

const HOOK_MS = 60_000;
const WIDTH = 1280;
// The border's own width, and what a drag may be off by.
const NEAR = 12;
const TURN = 'Watch the trains.';
// What draws last on a tab with a large library to load, which holds up the page: VS Code's files, the last chart and
// the last machine's diagram.
const LAST_DRAWN: Record<string, string[]> = {
  '/files/': ['[role="tree"]'],
  '/system/': [
    '[data-chart="filed"] canvas[style]',
    '[data-machine="train"] svg',
  ],
};

const { open } = sharedChat(undefined, {
  [`A wide one.\n\n\`\`\`\n${'x'.repeat(600)}\n\`\`\`\n`]: 0,
});

const tabOf = (page: Page) =>
  page.getByRole('region', { name: 'tf', exact: true });
const drag = (page: Page, x: number) =>
  dragTo(page, page.getByRole('separator', { name: 'Resize chat' }), x);

/** Every tab has the same chat beside it, so moving between them never moves it. */
describe.each(['/mod/', '/', '/files/', '/trains/', '/system/'])(
  'The tab at %s',
  address => {
    let page: Page;
    beforeAll(async () => {
      page = await open(TURN, address);
      const awaited = LAST_DRAWN[address] ?? [];
      for (const last of awaited) {
        await tabOf(page).locator(last).waitFor({ timeout: 20_000 });
      }
      await calm(page);
    }, HOOK_MS);

    /** The chat comes first and the tab, with the site's navigation, after it, in the monospace a terminal has. */
    test('sits to the right of the chat, in monospace', async () => {
      const chat = await boxOf(chatOf(page));
      const tab = await boxOf(tabOf(page));
      expect(chat.x).toBe(0);
      expect(tab.x).toBeGreaterThanOrEqual(chat.width);
      expect(
        await tabOf(page).getByRole('navigation', { name: 'tabs' }).isVisible(),
      ).toBe(true);
      expect(
        await page.evaluate(() => getComputedStyle(document.body).fontFamily),
      ).toContain('monospace');
    });

    /** Kevin: "Dragging the border to the right doesn't close to the right", as on the tabs that lay themselves out (#2686). */
    test('shuts when the border is dragged near the right edge', async () => {
      await drag(page, WIDTH * 0.85);
      await tabOf(page).waitFor({ state: 'hidden' });
      expect((await boxOf(chatOf(page))).width).toBeGreaterThan(WIDTH - NEAR);
    });
  },
);

/** The border between the chat and the review tab, on a page of its own for each test. */
describe("The chat's border", () => {
  let page: Page;
  beforeEach(async () => {
    page = await open(TURN);
    await page.locator('article.card', { hasText: 'A wide one.' }).waitFor();
  }, HOOK_MS);

  const chatWidth = async () => (await boxOf(chatOf(page))).width;

  /** One turn leaves most of the column empty, and the prompt box still belongs at its end, as in Claude Code (#2101). */
  test('has the prompt box at the foot of the window under a short session', async () => {
    const prompt = await boxOf(chatOf(page).getByRole('textbox'));
    const height = page.viewportSize()?.height ?? 0;
    expect(prompt.y + prompt.height).toBeLessThanOrEqual(height);
    expect(prompt.y + prompt.height).toBeGreaterThan(height - 120);
  });

  /** The border replaced the arrow that collapsed the chat (#2174). */
  test('is the only way to resize it: there is no collapse button', async () => {
    expect(
      await chatOf(page)
        .getByRole('button', { name: /collapse|expand/i })
        .count(),
    ).toBe(0);
  });

  /** The last leaves the tab just over the 20% of the window it shuts below. */
  test.each([400, 500, WIDTH * 0.78])(
    'stays where it is dropped, at %d',
    async x => {
      await drag(page, x);
      expect(Math.abs((await chatWidth()) - x)).toBeLessThan(NEAR);
    },
  );

  /** Kevin's snap point for the chat is 5% of the window. */
  test('dropped at the left edge shuts the chat, and dragged back opens it', async () => {
    const box = chatOf(page).getByRole('textbox');
    await drag(page, WIDTH * 0.04);
    await box.waitFor({ state: 'hidden' });
    expect((await boxOf(tabOf(page))).width).toBeGreaterThan(WIDTH - NEAR);
    await drag(page, 400);
    await box.waitFor();
    expect(Math.abs((await chatWidth()) - 400)).toBeLessThan(NEAR);
  });

  /** A tab shut at the right edge comes back the same way. */
  test('dropped at the right edge shuts the tab, and dragged back opens it', async () => {
    await drag(page, WIDTH * 0.85);
    await tabOf(page).waitFor({ state: 'hidden' });
    await drag(page, 700);
    await tabOf(page).waitFor();
    expect(Math.abs((await chatWidth()) - 700)).toBeLessThan(NEAR);
  });

  /** Kevin keeps the chat shut, so a reload must not open it again. */
  test('keeps the chat shut across a reload', async () => {
    await drag(page, 10);
    await page.reload();
    await page.locator('article.card', { hasText: 'A wide one.' }).waitFor();
    expect(await chatOf(page).getByRole('textbox').isVisible()).toBe(false);
  });

  /** The flag's 600-character line once ran under the chat (#1934). */
  test.each([
    ['open', undefined],
    ['shut', 10],
  ])('has nothing of the tab behind it with the chat %s', async (_state, x) => {
    if (x !== undefined) {
      await drag(page, x);
    }
    const border = await boxOf(
      page.getByRole('separator', { name: 'Resize chat' }),
    );
    for (const part of ['.pages', 'main:visible', 'article.card']) {
      const { x: left } = await boxOf(page.locator(part));
      expect(left, part).toBeGreaterThanOrEqual(border.x + border.width);
    }
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(WIDTH);
  });
});
