/**
 * The review page's chat follows the Claude Code session's transcript through tf's loop (#2172). The loop restarts
 * often, and while it is down the review server answers 503. The open chat must pick the stream up again once the
 * loop is back, with no reload (#2265).
 */
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, readlinkSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { type Browser, chromium } from 'playwright-core';
import { afterAll, beforeAll, onTestFinished, test } from 'vitest';
import { chatSession, sessionEnv } from '../../../utils-scheduled-to-be-deleted/chat-session.ts';
import { wiremockEnv, wiremockRequests } from '../../../utils/wiremock.ts';
import { gitRepo } from '../../../utils/repos.ts';
import { startLoop, cli, loopLog } from '../../../utils/tf.ts';

// Port 0 takes a port the system has free, so specs in parallel never draw one already taken (#2511).
const freeReviewPort = (cwd: string) => writeFileSync(path.join(cwd, '.twilightfactory.toml'), '[review.server]\nport = 0\n');

const servers: ChildProcess[] = [];
afterAll(() => {
  for (const child of servers) {
    child.kill('SIGKILL');
  }
});

// Starts `tf review-server` in `cwd` and resolves the URL it prints. It lives until the file ends. A server that exits
// first fails with its stderr, so the cause shows in the run's log.
const serveReview = (cwd: string, env: NodeJS.ProcessEnv = process.env) => {
  const child = spawn(cli[0], [...cli.slice(1), 'review-server'], { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
  servers.push(child);
  return new Promise<string>((resolve, reject) => {
    let out = '';
    let err = '';
    child.stdout.on('data', chunk => {
      out += String(chunk);
      if (out.includes('\n')) {
        resolve(out.split('\n')[0] ?? '');
      }
    });
    child.stderr.on('data', chunk => {
      err += String(chunk);
    });
    child.on('exit', code => reject(new Error(`review-server exited ${code} before printing a URL:\n${err}`)));
  });
};

const WAIT_MS = 15_000;

let browser: Browser;
beforeAll(async () => {
  browser = await chromium.launch();
});
afterAll(async () => {
  await browser?.close();
});

const serve = (cwd: string, env: Record<string, string | undefined>) => serveReview(cwd, env);

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=tf', '-c', 'user.email=tf@example.com', ...args], { cwd, encoding: 'utf8' }).trim();

// Kills every `tf run` in `cwd`, as a loop that stops for a rebuild would.
const stopLoops = (cwd: string) => {
  for (const pid of readdirSync('/proc')) {
    if (!/^\d+$/.test(pid)) {
      continue;
    }
    try {
      const argv = readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').filter(Boolean);
      if (argv.at(-1) === 'run' && readlinkSync(`/proc/${pid}/cwd`) === cwd) {
        process.kill(Number(pid), 'SIGKILL');
      }
    } catch {
      // Gone already, or not ours to read.
    }
  }
};

/**
 * With a chat open on a turn, tf's loop stops until the browser's retry meets the review server's 503, and starts again. A turn the session
 * adds after that shows in the open page with no reload.
 */
test('The review chat resumes after tf loop restarts, without a reload', async () => {
  const cwd = await gitRepo();
  const dir = path.join(cwd, '.tf', 'review', 'aaaa');
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'comment.toml'), 'target = "pr"\nlevel = 0\ncomment = "Changes a machine."\nsource = "issue #2265"\n');
  git(cwd, 'add', '.tf');
  git(cwd, 'commit', '-q', '-m', 'flags');
  git(cwd, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  freeReviewPort(cwd);
  const { log } = await wiremockRequests();
  const env = startLoop(cwd, { ...process.env, ...wiremockEnv('review/review-files', log, 'gho_review'), ...sessionEnv() });
  const session = chatSession(cwd, env, [{ role: 'user', text: 'Why level 0?' }]);
  const url = await serve(cwd, env);
  const page = await browser.newPage();
  onTestFinished(() => page.close());
  await page.goto(url);

  const chat = page.getByRole('complementary', { name: 'chat' });
  await chat.getByText('Why level 0?').waitFor({ timeout: WAIT_MS });

  // The loop stays down until the page has tried the stream and met the 503, rather than for a fixed time (#2747).
  const refused = page.waitForResponse(response => response.url().endsWith('/api/chat/stream') && response.status() === 503, { timeout: WAIT_MS });
  stopLoops(realpathSync(cwd));
  await refused;
  const loop = spawn(cli[0], [...cli.slice(1), 'run'], { cwd, env: { ...env, ...wiremockEnv('review/review-files', loopLog(log)) }, stdio: 'ignore' });
  onTestFinished(() => {
    loop.kill('SIGKILL');
  });

  session.say('assistant', 'Back again.');
  await chat.getByText('Back again.').waitFor({ timeout: WAIT_MS });
}, 60_000);
