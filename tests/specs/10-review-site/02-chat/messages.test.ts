/**
 * The review site's chat is the Claude Code session that runs tf's mod (#1628, #2172), and works like Claude Code's own
 * (#2101): the session's turns above, a prompt box below them. The session has more turns than fit the column.
 */
import { readFile } from 'node:fs/promises';
import type { Locator, Page } from 'playwright-core';
import { beforeEach, describe, expect, test } from 'vitest';
import { chatTurn } from '../../../utils/chat-session.ts';
import {
  boxOf,
  chatOf,
  fromBottom,
  sharedChat,
} from '../../../utils/chat-site.ts';
import { timeLeft } from '../../../utils/until.ts';

const HOOK_MS = 60_000;
const TURNS = 40;
const LATEST = `Earlier turn ${TURNS - 1}.`;
// What a screenshot's file holds. Nothing here draws it.
const PNG = Buffer.from('a screenshot').toString('base64');

const { open, session, url } = sharedChat(
  Array.from({ length: TURNS }, (_, at) =>
    chatTurn(at % 2 === 0 ? 'user' : 'assistant', `Earlier turn ${at}.`),
  ).join(''),
  { 'Changes a machine.': 0, 'A guess made alone.': 2 },
);

const sendFrom = async (page: Page, message: string) => {
  await chatOf(page).getByRole('textbox').fill(message);
  await chatOf(page).getByRole('button', { name: 'Send' }).click();
};

/** The chat on a page just opened. */
describe('The chat', () => {
  let page: Page;
  let chat: Locator;
  let box: Locator;
  let log: Locator;
  beforeEach(async () => {
    page = await open(LATEST);
    chat = chatOf(page);
    box = chat.getByRole('textbox');
    log = chat.locator('.chat-log');
    await page
      .locator('article.card', { hasText: 'Changes a machine.' })
      .waitFor();
  }, HOOK_MS);

  const marker = (locator: Locator) =>
    locator.evaluate(element => getComputedStyle(element, '::before').content);

  /** Not chat bubbles on either side: `>` before Kevin's turns and `⏺` before Claude's. */
  test('marks turns as Claude Code does, on one left edge', async () => {
    const user = chat.getByText(`Earlier turn ${TURNS - 2}.`);
    const assistant = chat.getByText(LATEST);
    expect(await marker(user)).toContain('>');
    expect(await marker(assistant)).toContain('⏺');
    expect((await boxOf(user)).x).toBe((await boxOf(assistant)).x);
  });

  /** Claude Code's prompt is a bare `>`, and Kevin asked for no hint text in it. */
  test('has an empty prompt box marked with >', async () => {
    expect(await marker(chat.locator('form'))).toContain('>');
    expect(await box.getAttribute('placeholder')).toBeNull();
    expect(await box.inputValue()).toBe('');
  });

  /** The turns scroll in the space above it, and the page itself never does. */
  test('keeps the prompt box at the foot of the window, below the latest turn', async () => {
    const height = page.viewportSize()?.height ?? 0;
    const prompt = await boxOf(box);
    const turns = await boxOf(log);
    const foot = prompt.y + prompt.height;
    expect(foot).toBeLessThanOrEqual(height);
    expect(foot).toBeGreaterThan(height - 120);
    expect(turns.y + turns.height).toBeLessThanOrEqual(prompt.y);
    expect(await fromBottom(log)).toBeLessThan(2);
    expect(
      await page.evaluate(() => document.documentElement.scrollHeight),
    ).toBeLessThanOrEqual(height);
  });

  /** As in Claude Code. */
  test('sends on Enter, and adds a line on Shift+Enter', async () => {
    await box.pressSequentially('First line');
    await box.press('Shift+Enter');
    await box.pressSequentially('second line');
    expect(await box.inputValue()).toBe('First line\nsecond line');
    expect(session().sent().join()).not.toContain('First line');
    await box.press('Enter');
    await expect
      .poll(session().sent, { timeout: timeLeft() })
      .toContain('First line\nsecond line');
    expect(await box.inputValue()).toBe('');
  });

  /** The page keeps no log of its own: a message shows once the session has it, and a reload reads it back. */
  test('shows a message once the session takes it, on the next card and after a reload', async () => {
    await sendFrom(page, 'And this one?');
    await expect
      .poll(session().sent, { timeout: timeLeft() })
      .toContain('And this one?');
    expect(await chat.getByText('And this one?').count()).toBe(0);
    session().say('user', 'And this one?');
    await chat.getByText('And this one?').waitFor();
    await page.getByRole('button', { name: 'next' }).click();
    await page
      .locator('article.card', { hasText: 'A guess made alone.' })
      .waitFor();
    expect(await chat.getByText('And this one?').count()).toBe(1);
    await page.reload();
    await chat.getByText('And this one?').waitFor();
  });

  /** The message names a file the session can open, as a mod's prompt can't carry an image (#2579). */
  test('sends an image dropped on it with the message', async () => {
    const files = await page.evaluateHandle(base64 => {
      const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
      const transfer = new DataTransfer();
      transfer.items.add(new File([bytes], 'shot.png', { type: 'image/png' }));
      return transfer;
    }, PNG);
    await box.dispatchEvent('dragover', { dataTransfer: files });
    await box.dispatchEvent('drop', { dataTransfer: files });
    await box.fill('What is this?');
    await box.press('Enter');
    const asked = () =>
      session()
        .sent()
        .find(text => text.startsWith('What is this?'));
    await expect.poll(asked, { timeout: timeLeft() }).toBeDefined();
    const image = /\/\S+\.png/.exec(asked() ?? '')?.[0] ?? '';
    expect((await readFile(image)).toString('base64')).toBe(PNG);
  });

  const scrollTo = (top: number) =>
    log.evaluate(async (element, to) => {
      element.scrollTop = to;
      // The log lays itself out again on the frames after a scroll.
      for (const _ of [1, 2, 3, 4]) {
        await new Promise(requestAnimationFrame);
      }
    }, top);

  /** In a busy session every turn once pulled Kevin away from what he was reading (#2269). */
  test('keeps its place while Kevin reads back, and follows new turns at the bottom', async () => {
    await scrollTo(0);
    await chat.getByText('Earlier turn 0.', { exact: true }).waitFor();
    const height = () => log.evaluate(element => element.scrollHeight);
    const before = await height();
    session().say('assistant', 'A turn while reading back.');
    await expect.poll(height, { timeout: timeLeft() }).toBeGreaterThan(before);
    expect(await log.evaluate(element => element.scrollTop)).toBe(0);

    await scrollTo(before * 2);
    session().say('assistant', 'A turn at the bottom.');
    await chat.getByText('A turn at the bottom.').waitFor();
    expect(await fromBottom(log)).toBeLessThan(2);
  });

  /** Each tab was once a page load, which dropped a half-typed message (#2224). */
  describe('with a half-typed message, scrolled back', () => {
    const state = async () => ({
      draft: await box.inputValue(),
      scroll: await log.evaluate(element => element.scrollTop),
    });
    const show = async (name: string, content: string) => {
      await page
        .getByRole('navigation', { name: 'tabs' })
        .getByRole('link', { name, exact: true })
        .click();
      await page.locator(content).waitFor();
    };
    let before: Awaited<ReturnType<typeof state>>;
    beforeEach(async () => {
      await box.fill('a half-typed question');
      await scrollTo(120);
      before = await state();
      if (before.scroll === 0) {
        throw new Error('the chat did not scroll');
      }
    }, HOOK_MS);

    /** The chat stays as it was beside each of the other tabs. */
    test.each([
      ['trains', '#trains'],
      ['files', '#workbench'],
    ])('keeps its draft and its place on the %s tab', async (name, content) => {
      await show(name, content);
      expect(await state()).toEqual(before);
    });

    /** Kevin has two ways back to the tab he left. */
    describe('back on a tab he left', () => {
      beforeEach(async () => {
        await show('trains', '#trains');
        await show('files', '#workbench');
      }, HOOK_MS);

      /** The tab's own link. */
      test('keeps its draft and its place after a click on the tab', async () => {
        await show('review', '#reviews');
        expect(await state()).toEqual(before);
      });

      /** The browser's back button, as the tabs are addresses of their own (#2224). */
      test("keeps its draft and its place after the browser's back button", async () => {
        await page.goBack();
        await page.locator('#trains').waitFor();
        expect(await state()).toEqual(before);
      });
    });
  });
});

/** Every way Kevin has of getting to the site, in a browser that never saw tf's link. None needs a key (#3228). */
describe.each([
  ['the link tf prints', () => url()],
  ['a bookmark of a tab (#2736)', () => new URL('/system/', url()).href],
  [
    'another name for the machine',
    () => url().replace(/\/\/[^:/]+/, '//127.0.0.1'),
  ],
])('The chat opened from %s', (name, address) => {
  let page: Page;
  beforeEach(async () => {
    page = await open(LATEST, address());
  }, HOOK_MS);

  /** It once said Kevin had to go back to a terminal for a new link (#2223). */
  test('takes his message', async () => {
    await sendFrom(page, `From ${name}.`);
    await expect
      .poll(session().sent, { timeout: timeLeft() })
      .toContain(`From ${name}.`);
  });
});
