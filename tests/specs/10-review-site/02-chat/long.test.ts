/**
 * The chat on a session tens of megabytes long, as a real one gets. It once stopped at a turn from days ago (#2214). It
 * opens on the latest turns, reads further back as Kevin scrolls up, and draws only what is near the screen (#2220).
 */
import type { Locator, Page } from 'playwright-core';
import { beforeEach, expect, test } from 'vitest';
import { chatTurn } from '../../../utils/chat-session.ts';
import { chatOf, fromBottom, sharedChat } from '../../../utils/chat-site.ts';
import { timeLeft } from '../../../utils/until.ts';

const EXCHANGES = 300;
const LATEST = `Turn ${EXCHANGES - 1} answers.`;
// More than a screen of turns, and far fewer than the 100 the page is sent at a time.
const DRAWN = 60;
const OUTPUT = 'x'.repeat(100_000);

const line = (entry: object) => `${JSON.stringify(entry)}\n`;

// Kevin's prompt, the lines Claude Code keeps between it and the answer, and the answer. Two turns among them.
const exchange = (n: number) => {
  const id = `toolu_${n}`;
  return [
    chatTurn('user', `Turn ${n} asks.`),
    line({
      type: 'user',
      isMeta: true,
      message: { role: 'user', content: 'A note.' },
    }),
    line({
      type: 'assistant',
      message: {
        role: 'assistant',
        content: [
          { type: 'tool_use', id, name: 'Bash', input: { command: 'ls' } },
        ],
      },
    }),
    line({
      type: 'user',
      message: {
        role: 'user',
        content: [{ type: 'tool_result', tool_use_id: id, content: OUTPUT }],
      },
    }),
    ...(n % 150 === 149
      ? [
          line({ type: 'system', subtype: 'compact_boundary' }),
          line({
            type: 'user',
            isCompactSummary: true,
            message: { role: 'user', content: `Summary up to ${n}.` },
          }),
        ]
      : []),
    chatTurn('assistant', `Turn ${n} answers.`),
  ].join('');
};

const { open, session } = sharedChat(
  Array.from({ length: EXCHANGES }, (_, n) => exchange(n)).join(''),
);

let page: Page;
let chat: Locator;
let log: Locator;
beforeEach(async () => {
  page = await open(LATEST);
  chat = chatOf(page);
  log = chat.locator('.chat-log');
}, 60_000);

/** Only Kevin's and Claude's words are turns: no tool output, note or compaction summary. */
test('It opens at the latest turn, follows new ones, and draws only a few', async () => {
  expect(await fromBottom(log)).toBeLessThan(2);
  expect(await chat.getByText('Summary up to').count()).toBe(0);
  session().say('assistant', 'A turn after the page opened.');
  await chat.getByText('A turn after the page opened.').waitFor();
  await expect
    .poll(() => fromBottom(log), { timeout: timeLeft() })
    .toBeLessThan(2);
  expect(await log.locator('.message').count()).toBeLessThan(DRAWN);
});

/** Each scroll to the top reads the page of turns before, until there are none. */
test('Scrolled up, it reads back to the start of the session, and still draws only a few', async () => {
  const first = chat.getByText('Turn 0 asks.', { exact: true });
  expect(await first.count()).toBe(0);
  await expect
    .poll(
      async () => {
        await log.evaluate(element => {
          element.scrollTop = 0;
        });
        return first.count();
      },
      { timeout: timeLeft(), interval: 10 },
    )
    .toBe(1);
  expect(await log.locator('.message').count()).toBeLessThan(DRAWN);
});
