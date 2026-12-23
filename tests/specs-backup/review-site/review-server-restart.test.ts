/**
 * The review site stays up while the mod shows its URL (#2766). A mod reload once killed the review server while the
 * pane still showed its URL, and nothing started a new one, so the site refused every connection.
 */
import { readdirSync, readFileSync, readlinkSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';
import { expect } from 'vitest';
import { startClaude } from '../../utils/claude-code.ts';
import { repo } from '../../utils-scheduled-to-be-deleted/review-repos.ts';
import { wiremockEnv, wiremockRequests } from '../../utils/wiremock.ts';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

const URL_SHOWN = /http:\/\/localhost:\d+\/\S*/;

const shownUrl = (term: ReturnType<typeof startClaude>) =>
  term
    .getBuffer()
    .map(row => row.join(''))
    .map(line => URL_SHOWN.exec(line)?.[0])
    .find(Boolean);

// The `tf review-server` processes running in the checkout, read from /proc so the spec needs no ps.
const reviewServers = (checkout: string) =>
  readdirSync('/proc')
    .filter(entry => /^\d+$/.test(entry))
    .filter(pid => {
      try {
        return readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').includes('review-server') && readlinkSync(`/proc/${pid}/cwd`) === checkout;
      } catch {
        return false;
      }
    })
    .map(Number);

const status = (url: string) =>
  fetch(url, { signal: AbortSignal.timeout(2000) }).then(
    answer => answer.status,
    () => 0,
  );

/** A review server that dies while the pane shows its URL comes back on that URL, as when a mod reload kills it. */
test('The review site answers again after its server dies while the mod shows its URL', async ({ terminal }) => {
  const { log } = await wiremockRequests();
  const env = { ...wiremockEnv('pr-pane/recent', log, 'gho_mod') };
  const { dir } = await repo();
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
  const url = shownUrl(term) as string;
  expect(await status(url)).toBe(200);

  const servers = reviewServers(dir);
  expect(servers.length).toBeGreaterThan(0);
  for (const pid of servers) {
    process.kill(pid, 'SIGKILL');
  }
  await expect.poll(() => status(url), { timeout: 5000 }).not.toBe(200);
  await expect.poll(() => status(url), { timeout: 30_000, interval: 500 }).toBe(200);
}, 90_000);
