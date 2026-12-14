/** tf's review site starts and its page loads in a browser. If this fails, Kevin has no page to review merged work on. */
import { type ChildProcess, execFile, spawn } from 'node:child_process';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { chromium } from 'playwright-core';
import { expect, onTestFinished, test } from 'vitest';

// A checkout with no GitHub remote, so the site starts without tf's loop behind it.
const serve = async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tf-review-'));
  await promisify(execFile)('git', ['init', '-q'], { cwd });
  await writeFile(path.join(cwd, '.twilightfactory.toml'), '[review.server]\nport = 0\n');
  const child: ChildProcess = spawn('tf', ['review-server'], { cwd });
  onTestFinished(() => {
    child.kill('SIGKILL');
  });
  return new Promise<string>((resolve, reject) => {
    let out = '';
    child.stdout?.on('data', chunk => {
      out += String(chunk);
      const url = /http:\/\/\S+/.exec(out)?.[0];
      if (url) {
        resolve(url);
      }
    });
    child.stderr?.on('data', chunk => {
      out += String(chunk);
    });
    child.on('exit', code => reject(new Error(`tf review-server exited ${code}:\n${out}`)));
  });
};

/** Starts the site as tf does and opens its page. */
test('It serves the review site and loads its page', { timeout: 10_000 }, async () => {
  const url = await serve();
  const browser = await chromium.launch();
  onTestFinished(() => browser.close());
  const page = await browser.newPage();
  const errors: string[] = [];
  page.on('pageerror', error => {
    errors.push(error.message);
  });
  await page.goto(url);
  expect(await page.title()).toBe('tf review');
  // A fixed label of the pane, drawn once its script has run.
  await page.getByText('release', { exact: true }).waitFor();
  expect(errors).toEqual([]);
});
