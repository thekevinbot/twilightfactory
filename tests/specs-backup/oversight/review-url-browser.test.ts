/**
 * The URL the pane shows, as the mod's own review server serves it, opened in a real browser (#1627).
 */
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';
import { chromium } from 'playwright-core';
import { expect, onTestFinished } from 'vitest';
import { startClaude } from '../../utils/claude-code.ts';
import { repo } from '../../utils-scheduled-to-be-deleted/review-repos.ts';
import { wiremockEnv, wiremockRequests } from '../../utils/wiremock.ts';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

const URL_SHOWN = /http:\/\/localhost:\d+\//;

const shownUrl = (term: ReturnType<typeof startClaude>) =>
  term
    .getBuffer()
    .map(row => row.join(''))
    .map(line => URL_SHOWN.exec(line)?.[0])
    .find(Boolean);

const FLAG = 'target = "pr"\nlevel = 2\ncomment = "Opened from the pane."\nsource = "issue #1627"\n';

/** A flag in .tf/review shows up as one card on the page, so the served site reads the repository it runs in. */
test('The review URL the pane shows opens the review page with its card', async ({ terminal }) => {
  const { dir } = await repo({ '.tf/review/abcd/comment.toml': FLAG, '.twilightfactory.toml': '[review.server]\nport = 0\n' });
  const { log } = await wiremockRequests();
  const env = { ...wiremockEnv('pr-pane/recent', log, 'gho_mod') };
  const term = startClaude(terminal, dir, mod, env, { cols: 160 });
  await expectTerminal(term.getByText(/Claude Code v\d/)).toBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText(/review +release/)).toBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText(/#91 /)).toBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText(/tests running/)).toBeVisible({ timeout: 15_000 });
  term.write('\x18');
  term.write('\t');
  await expectTerminal(term.getByText('x close')).toBeVisible();
  // Up from the list's first row rings the status, off the list, so the command bar goes. Right rings review, whose
  // Enter shows the URL; on the status Enter would open the run menu instead.
  term.write('\x1b[A');
  await expectTerminal(term.getByText('x close')).notToBeVisible();
  term.write('\x1b[C');
  await expectTerminal(term.getByText(/review(?= +release)/)).toHaveStyle({ reverse: true }, { timeout: 15_000 });
  term.write('\r');
  await expect.poll(() => shownUrl(term), { timeout: 15_000 }).toBeDefined();

  const browser = await chromium.launch();
  onTestFinished(() => browser.close());
  const page = await browser.newPage();
  const response = await page.goto(shownUrl(term) as string);
  expect(response?.status()).toBe(200);
  await page.locator('article.card', { hasText: 'Opened from the pane.' }).waitFor({ timeout: 15_000 });
  expect(await page.locator('article.card').count()).toBe(1);
}, 60_000);
