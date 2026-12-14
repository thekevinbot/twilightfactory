/** The docs site builds and its home page loads in a browser. If this fails, the published docs are broken. */
import { type ChildProcess, execFile, spawn } from 'node:child_process';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify, stripVTControlCharacters } from 'node:util';
import { chromium } from 'playwright-core';
import { expect, onTestFinished, test } from 'vitest';

const docs = fileURLToPath(new URL('../../../packages/docs', import.meta.url));
const vitepress = path.join(docs, 'node_modules/.bin/vitepress');
const vite = fileURLToPath(new URL('../../../node_modules/.bin/vite', import.meta.url));

// vitepress preview ignores --outDir, so vite serves the build.
const serve = (root: string) => {
  const child: ChildProcess = spawn(vite, ['preview', '--outDir', 'dist', '--port', '0'], { cwd: root });
  onTestFinished(() => {
    child.kill('SIGKILL');
  });
  return new Promise<string>((resolve, reject) => {
    let out = '';
    child.stdout?.on('data', chunk => {
      out += String(chunk);
      const url = /http:\/\/\S+/.exec(stripVTControlCharacters(out))?.[0];
      if (url) {
        resolve(url);
      }
    });
    child.on('exit', code => reject(new Error(`vite preview exited ${code}:\n${out}`)));
  });
};

/** Builds the site as CI would, serves the build, and opens its home page. */
test('It builds the docs and loads their home page', { timeout: 10_000 }, async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'tf-docs-'));
  await promisify(execFile)(vitepress, ['build', '--outDir', path.join(root, 'dist')], { cwd: docs });
  const url = await serve(root);
  const browser = await chromium.launch();
  onTestFinished(() => browser.close());
  const page = await browser.newPage();
  const errors: string[] = [];
  page.on('pageerror', error => {
    errors.push(error.message);
  });
  await page.goto(url);
  expect(await page.title()).toContain('Twilight Factory');
  await page.getByRole('heading', { level: 1, name: 'Twilight Factory' }).waitFor();
  expect(errors).toEqual([]);
});
