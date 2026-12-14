/**
 * The mod's review view sits in a narrow column, so the review site's keyed link wraps over several lines, and a click
 * opens only its first: the plain address, which carries no key, so the page's chat can't send (#2736). The view's
 * copy link button copies the whole link instead.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';
import { startClaude } from '../../utils/claude-code.ts';
import { wiremockEnv, wiremockRequests } from '../../utils/wiremock.ts';
import { gitRepo } from '../../utils/repos.ts';

// Port 0 takes a port the system has free, so specs in parallel never draw one already taken (#2511).
const freeReviewPort = (cwd: string) => writeFileSync(path.join(cwd, '.twilightfactory.toml'), '[review.server]\nport = 0\n');

const WAIT_MS = 20_000;

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

const reviewRepo = async () => {
  const cwd = await gitRepo();
  mkdirSync(path.join(cwd, '.tf'), { recursive: true });
  freeReviewPort(cwd);
  return cwd;
};

/**
 * Kevin opens the review view from the status row, once it shows the site's link, moves to copy link and presses it.
 * tf tells him the link is copied.
 */
test('The review view copies the review site’s link', async ({ terminal }) => {
  const { log } = await wiremockRequests();
  const term = startClaude(terminal, await reviewRepo(), mod, { ...wiremockEnv('claude-code/issue-row-robot-long', log, 'gho_mod') }, { cols: 160 });
  await expectTerminal(term.getByText(/review +release/)).toBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText(/#91 /)).toBeVisible({ timeout: 15_000 });
  term.write('\x18');
  term.write('\t');
  await expectTerminal(term.getByText('x close')).toBeVisible({ timeout: 15_000 });
  term.write('\x1b[A');
  await expectTerminal(term.getByText('x close')).notToBeVisible({ timeout: 15_000 });
  term.write('\x1b[C');
  await expectTerminal(term.getByText(/review(?= +release)/)).toHaveStyle({ reverse: true }, { timeout: 15_000 });
  term.write('\r');
  await expectTerminal(term.getByText(/http:\/\//)).toBeVisible({ timeout: WAIT_MS });
  term.write('\x1b[C');
  await expectTerminal(term.getByText('copy link')).toHaveStyle({ reverse: true }, { timeout: 15_000 });
  term.write('\r');
  await expectTerminal(term.getByText("tf: copied the review site's link")).toBeVisible({ timeout: WAIT_MS });
}, 60_000);
