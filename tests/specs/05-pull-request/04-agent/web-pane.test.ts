/**
 * A failed split's card shows how its culprit's agent is doing, and opens that agent (#2870). Kevin, on a card that
 * read only "failed": "if something is failed, I'd expect to see an agent working on it, and I'd expect to be able to
 * click into that agent." The split, its pull requests and its failed run come from the sync's store (#3396).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Locator, Page } from 'playwright-core';
import { beforeAll, expect, test } from 'vitest';
import { openPage } from '../../../utils/browser.ts';
import { chatSession } from '../../../utils/chat-session.ts';
import {
  feeder,
  startTrain,
  trainRun,
  trainStore,
} from '../../../utils/train.ts';
import {
  pushHeads,
  pushTrain,
  trainCheckout,
} from '../../../utils/train-git.ts';
import { timeLeft, until } from '../../../utils/until.ts';
import { serveWebPane } from '../../../utils/web-pane.ts';
import { whenDone } from '../../../utils/when-done.ts';

const repo = 'acme/widgets';
const SPLIT = 'split-19-a';
// Inside a test's second, so a wait that fails says what it waited for.

let checkout: Awaited<ReturnType<typeof trainCheckout>>;
let session: ReturnType<typeof chatSession>;
let page: Page;
let card: Locator;

beforeAll(async () => {
  checkout = await trainCheckout(repo, [16]);
  pushHeads(checkout.cwd, checkout.heads);
  const sha = pushTrain(checkout.cwd, checkout.main, checkout.heads, SPLIT);
  // The spec plays the mod: it starts #16's agent once tf asked for it and the card has said it isn't.
  const loop = await startTrain(
    checkout,
    {
      ...trainStore(checkout, [
        feeder(checkout, 16),
        { number: 21, head: SPLIT, sha },
      ]),
      'runs/4242.json': trainRun(repo, 4242, SPLIT, sha, {
        conclusion: 'failure',
        updatedAt: new Date().toISOString(),
      }),
    },
    { answers: false },
  );
  await until(() => loop.starts().length > 0, 20_000);
  session = chatSession(checkout.cwd, loop.env);
  const site = await serveWebPane({ cwd: checkout.cwd, env: loop.env });
  whenDone(() => site.stop());
  ({ page } = await openPage(site.url));
  await page
    .locator('nav.pages')
    .getByRole('link', { name: 'trains', exact: true })
    .click();
  card = page.locator(`section.lane[data-branch="${SPLIT}"]`);
  await card.waitFor({ timeout: 20_000 });
}, 60_000);

/**
 * Pull request #16 rode split-19-a alone and its run failed. Before its agent starts, the card says so. Once it works,
 * the card says it is working, and clicking that opens the agent's own messages in the chat.
 */
test("A failed split's card shows its culprit's agent, not started and then working, and clicking it opens the agent", async () => {
  expect(await card.locator('header .state').textContent()).toBe('failed');
  await expect
    .poll(() => card.locator('.agent').textContent(), { timeout: timeLeft() })
    .toBe('pr #16 not started');

  const state = path.join(
    checkout.cwd,
    '.worktrees',
    'issue-16',
    '.state',
    'pr',
  );
  mkdirSync(state, { recursive: true });
  writeFileSync(
    path.join(state, 'agent.json'),
    JSON.stringify({ state: 'working', tries: 1, pid: process.pid }),
  );
  session.subagent('p16', 'pr #16', 'Found why the split failed.');
  const agent = card.getByRole('button', { name: 'pr #16 working' });
  await agent.waitFor({ timeout: timeLeft() });
  const entry = page
    .getByRole('complementary', { name: 'chat' })
    .getByRole('list', { name: 'agents' })
    .getByRole('listitem')
    .filter({ hasText: 'pr #16' });
  await entry.waitFor({ timeout: timeLeft() });

  await agent.click();
  await expect
    .poll(
      () =>
        entry
          .getByRole('button', { name: /pr #16/ })
          .getAttribute('aria-expanded'),
      { timeout: timeLeft() },
    )
    .toBe('true');
  await expect
    .poll(() => entry.textContent(), { timeout: timeLeft() })
    .toContain('Found why the split failed.');
});
