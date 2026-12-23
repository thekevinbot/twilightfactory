/**
 * The review action in the tf pane starts a local review server and shows its URL (#1208).
 */
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';
import { expect } from 'vitest';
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

/** The pane shows a link, not the diff or the mark-reviewed controls, and the link serves the review site. */
test('Opening the review shows only the URL of a local Vite server, which serves the review site (#1208, #1400, #1446)', async ({ terminal }) => {
  const { log } = await wiremockRequests();
  const env = { ...wiremockEnv('pr-pane/recent', log, 'gho_mod') };
  const term = startClaude(terminal, (await repo()).dir, mod, env, { cols: 160 });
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
  expect(term.getByText('diff --git').cells).toHaveLength(0);
  expect(term.getByText('mark reviewed').cells).toHaveLength(0);

  const page = await fetch(shownUrl(term) as string);
  expect(page.status).toBe(200);
  expect(await page.text()).toContain('<title>tf review</title>');
});
