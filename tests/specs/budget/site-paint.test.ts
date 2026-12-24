/**
 * How soon each tab of the review site draws, after a busy month and with a long chat beside it. Kevin: "every pane
 * should load in < .5s" (#2315). Each was slow once: the review tab with hundreds of flags (#2246), the pane beside a
 * long chat (#2247), the board (#2874) and the system tab over a week of agents (#3327).
 */
import { setTimeout as sleep } from 'node:timers/promises';
import type { Page } from 'playwright-core';
import { beforeAll, describe, expect, test } from 'vitest';
import { browser } from '../../utils/browser.ts';
import { timed } from '../../utils/budget.ts';
import { busyMonth, configDir } from '../../utils/busy-month.ts';
import { tfStatus } from '../../utils/loop.ts';
import { sharedLoop } from '../../utils/warm-loop.ts';
import { serveWebPane } from '../../utils/web-pane.ts';
import { whenDone } from '../../utils/when-done.ts';

const BUDGET_MS = 500;
const HOOK_MS = 60_000;
const TURNS = 800;
// Long enough for a tab, which reads tf every 3 s, to do so again.
const OPEN_MS = 4000;
const repo = 'acme/widgets';
// The row of the newest open issue.
const NEWEST = `.issue-row[data-number="${3040}"]`;

const config = await configDir();
const tf = sharedLoop(
  repo,
  async ({ cwd, env, seed }) => {
    await seed(await busyMonth(cwd, config, repo));
    await tfStatus(cwd, env, 15_000);
  },
  { env: { CLAUDE_CONFIG_DIR: config } },
);

let url = '';
beforeAll(async () => {
  const { cwd, env } = tf();
  const site = await serveWebPane({ cwd, env });
  ({ url } = site);
  return site.stop;
}, HOOK_MS);

// The chat of a long session, 800 KB in all, as /api/chat/stream sends it. No Claude Code runs here to have one. The
// page is asked not to reconnect, so it replays once.
const longChat = () => {
  const text = 'A long answer that goes on. '.repeat(36);
  const turns = Array.from({ length: TURNS }, (_, index) =>
    JSON.stringify({
      at: 1000 + index,
      role: index % 2 === 0 ? 'user' : 'assistant',
      text: `${index} ${text}`,
    }),
  );
  const events = turns.map(turn => `event: turn\ndata: ${turn}\n\n`).join('');
  return `retry: 600000\n\nevent: reset\ndata: {}\n\n${events}`;
};

// A page in a context of its own, so none reads another's cache, that notes on its own clock the first frame showing
// `selector` and the last click.
const watching = async (selector: string) => {
  const context = await browser.newContext({
    viewport: { width: 1600, height: 900 },
  });
  whenDone(() => context.close());
  const page = await context.newPage();
  await page.route('**/api/chat/stream*', route =>
    route.fulfill({
      status: 200,
      headers: { 'content-type': 'text/event-stream' },
      body: longChat(),
    }),
  );
  await page.addInitScript(watched => {
    Object.assign(globalThis, { clicked: 0 });
    document.addEventListener(
      'click',
      () => Object.assign(globalThis, { clicked: performance.now() }),
      { capture: true },
    );
    const observer = new MutationObserver(() => {
      if (document.querySelector(watched)) {
        observer.disconnect();
        requestAnimationFrame(() =>
          Object.assign(globalThis, { drawn: performance.now() }),
        );
      }
    });
    observer.observe(document, { childList: true, subtree: true });
  }, selector);
  return page;
};

// Ms from the last click, or the page starting to load without one, to the first frame with what it watches.
const drawn = async (page: Page) => {
  const ms = await page.waitForFunction(() => {
    const at = globalThis as unknown as { drawn?: number; clicked: number };
    return at.drawn === undefined ? undefined : at.drawn - at.clicked;
  });
  return Math.round((await ms.jsonValue()) as number);
};

const opened = async (tab: string, selector: string) => {
  const page = await watching(selector);
  await page.goto(new URL(tab, url).href);
  return { page, ms: await drawn(page) };
};

/** A page opened straight at a tab, timed from the start of its load. */
describe('A page opened at a tab', () => {
  /** What Kevin looks for first on each. */
  describe.each([
    ['mod', 'mod/', `.mod-pane ${NEWEST}`],
    ['review', '', '#reviews article.card'],
    ['trains', 'trains/', '#trains section.lane[data-branch="train"]'],
    ['system', 'system/', '#system figure[data-metric]'],
    ['any', 'mod/', '.chat-log .message'],
  ])('%s', (_name, tab, selector) => {
    let ms = 0;
    let turns = 0;
    let asked: string[] = [];
    beforeAll(async () => {
      const { github } = tf();
      const before = (await github.requests()).length;
      const first = await opened(tab, selector);
      ({ ms } = first);
      const last = first.page
        .locator('.chat-log .message')
        .filter({ hasText: new RegExp(`^${TURNS - 1} `) });
      await last.waitFor({ state: 'attached' });
      turns = await last.count();
      await sleep(OPEN_MS);
      asked = (await github.requests())
        .slice(before)
        .map(({ method, absoluteUrl }) => `${method} ${absoluteUrl}`);
    }, HOOK_MS);

    /** The chat's turns did arrive, so the page was busy with them. */
    test(`draws ${selector} within ${BUDGET_MS} ms`, () => {
      expect(turns).toBe(1);
      expect(ms).toBeLessThan(BUDGET_MS);
    });

    /** Every open tab shares one token with tf and its agents, and a train in flight once cost calls of its own (#2268). */
    test('asks GitHub nothing while it stays open', () => {
      expect(asked).toEqual([]);
    });
  });
});

/** The board needs no more than the table beside it, so it must not wait on which pull requests ride a train (#2874). */
describe('The board, opened from the table while the trains are slow to come', () => {
  let ms = 0;
  beforeAll(async () => {
    const page = await watching('.board-card');
    const held = Promise.withResolvers<undefined>();
    whenDone(() => held.resolve(undefined));
    await page.route('**/api/system*', async route => {
      await held.promise;
      await route.abort().catch(() => undefined);
    });
    await page.goto(new URL('mod/', url).href);
    await page.locator(NEWEST).waitFor();
    await page.locator('button[data-layout="board"]').click();
    ms = await drawn(page);
  }, HOOK_MS);

  /** From the click to the first card. */
  test(`draws a card within ${BUDGET_MS} ms`, () => {
    expect(ms).toBeLessThan(BUDGET_MS);
  });
});

/** The reads behind the two tabs that go through the most history. */
describe('A read over a busy month', () => {
  const read = async (route: string) => {
    let body: unknown;
    const ms = await timed(async () => {
      body = await (await fetch(`${url}api/${route}`)).json();
    });
    return { ms, body };
  };

  /** 200 trains, and a week of 150 agents' transcripts at two megabytes each. All of it must count (#3327). */
  test('/api/analytics counts every merge and agent', async () => {
    const { ms, body } = await read('analytics');
    const { events, tokens } = body as {
      events: unknown[];
      tokens: { agents: unknown[] };
    };
    expect(events).toHaveLength(600);
    expect(tokens.agents).toHaveLength(150);
    expect(ms).toBeLessThan(BUDGET_MS);
  });

  /** Each pull request's flag names the one that merged it, which took git seconds one flag at a time (#2246). */
  test('/api/reviews lists every flag', async () => {
    const { ms, body } = await read('reviews');
    const flags = body as { pr: object | null }[];
    expect(flags).toHaveLength(600);
    expect(flags.filter(({ pr }) => pr !== null)).toHaveLength(300);
    expect(ms).toBeLessThan(BUDGET_MS);
  });
});
