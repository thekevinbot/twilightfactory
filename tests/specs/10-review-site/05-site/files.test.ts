/**
 * The files tab is VS Code on main's head: a folder tree beside the open file, all in one page, with the address
 * following the file (#1629, #1965). Kevin opens it by this machine's name over plain http, where browsers hold back
 * parts VS Code leans on, so these do too (#2264).
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Page } from 'playwright-core';
import { beforeEach, describe, expect, test } from 'vitest';
import { addressOf, calm, openPage } from '../../../utils/browser.ts';
import { reviewSite } from '../../../utils/mod-tab.ts';
import { SOON_MS, timeLeft, until } from '../../../utils/until.ts';

const START_MS = 40_000;

const git = (cwd: string, ...args: string[]) =>
  execFileSync(
    'git',
    ['-c', 'user.name=tf', '-c', 'user.email=tf@example.com', ...args],
    { cwd, encoding: 'utf8' },
  ).trim();

// Commits the files as main's new head.
const toMain = (cwd: string, files: Record<string, string>) => {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(cwd, name)), { recursive: true });
    writeFileSync(path.join(cwd, name), text);
    git(cwd, 'add', name);
  }
  git(cwd, 'commit', '-q', '-m', 'files');
  git(cwd, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  return git(cwd, 'rev-parse', 'HEAD');
};

const site = reviewSite(
  {},
  {
    config: '\n[review.server]\nport = 0\nallowedHosts = ["tf.test"]\n',
    prepare: cwd => {
      const sha = toMain(cwd, {
        'README.md': '# Demo repo\n\nTop readme.\n',
        'src/main.ts':
          'const greeting = "hi";\nexport function hello() {\n  return greeting;\n}\n',
        'docs/guide.md': '# Guide\n\nSome *words*.\n',
      });
      writeFileSync(path.join(cwd, 'src/draft.ts'), 'not on main\n');
      return sha;
    },
  },
);

// Opens a page of the tab and marks it, since loading another page drops the mark.
const open = async (address: string) => {
  const url = new URL(`files/${address}`, site().url);
  url.hostname = 'tf.test';
  const { page, errors } = await openPage(url.href);
  await page.evaluate(() => Object.assign(globalThis, { tfStayed: true }));
  return { page, errors };
};
const stayed = (page: Page) =>
  page.evaluate(() => (globalThis as { tfStayed?: boolean }).tfStayed);

const row = (page: Page, name: string) =>
  page.getByRole('treeitem', { name, exact: true });
const tree = (page: Page) =>
  page
    .locator('.explorer-folders-view [role="treeitem"]')
    .evaluateAll(all =>
      all.map(
        each =>
          `${each.getAttribute('aria-level')} ${each.getAttribute('aria-label')}`,
      ),
    );
const source = (page: Page, text: string) =>
  page.locator('.monaco-editor .view-lines', { hasText: text });

// Markdown is drawn in a frame inside a frame.
const rendered = async (page: Page, text: string) => {
  for (const frame of page.frames()) {
    const found = await frame
      .getByText(text)
      .count()
      .catch(() => 0);
    if (found > 0) {
      return true;
    }
  }
  return false;
};

/** The tree shows main's top folder with `src` opened, and no file is open yet. */
describe('The files tab', () => {
  let page: Page;
  beforeEach(async () => {
    ({ page } = await open(''));
    await row(page, 'src').click({ timeout: START_MS });
    await row(page, 'main.ts').waitFor();
    await calm(page);
    page.setDefaultTimeout(SOON_MS);
  }, 60_000);

  /** Kevin reads what is on main, so a file that is only in the checkout stays out (#1629). Browsing loads no page (#1965). */
  test('Folders open in place, and a file opens beside them, with its address', async () => {
    expect(await tree(page)).toEqual([
      '1 docs',
      '1 src',
      '2 main.ts',
      '1 README.md',
    ]);
    await row(page, 'main.ts').click();
    await source(page, 'return greeting;').waitFor();
    expect((await addressOf(page)).pathname).toBe('/files/src/main.ts');
    expect(await stayed(page)).toBe(true);
  });
});

/** A link names a file and a line, as GitHub's do. */
describe('A link to line 2 of a file', () => {
  let page: Page;
  beforeEach(async () => {
    ({ page } = await open('src/main.ts#L2'));
    await source(page, 'return greeting;').waitFor({ timeout: START_MS });
    await calm(page);
    page.setDefaultTimeout(SOON_MS);
  }, 60_000);

  /** Code without its colors is hard to read, and they come a moment after the text (#1629). */
  test('Shows the code in color', async () => {
    await expect
      .poll(() =>
        page
          .locator('.monaco-editor .view-lines span span')
          .evaluateAll(
            all => new Set(all.map(each => getComputedStyle(each).color)).size,
          ),
      )
      .toBeGreaterThan(1);
  });

  /** Kevin can share the line he is on by copying the address (#1629). */
  test('Opens the file on that line, and a click on another puts it in the address', async () => {
    await page
      .locator('.line-numbers.active-line-number', { hasText: '2' })
      .waitFor();
    await source(page, 'return greeting;').getByText('return').click();
    await page.waitForURL(url => url.hash === '#L3');
    expect((await addressOf(page)).pathname).toBe('/files/src/main.ts');
  });
});

/** Each opens on a markdown file, already drawn. */
describe('A markdown file', () => {
  let page: Page;
  let errors: string[];
  beforeEach(async () => {
    ({ page, errors } = await open('README.md'));
    await until(() => rendered(page, 'Top readme.'), START_MS);
    await calm(page);
    page.setDefaultTimeout(SOON_MS);
  }, 60_000);

  /** Drawn, it reads best (#1629). By the machine's name it once showed blank (#2264). */
  test('Opens drawn', async () => {
    expect(await rendered(page, 'Top readme.')).toBe(true);
    expect(await rendered(page, '# Demo repo')).toBe(false);
    expect(errors).toEqual([]);
  });

  /** VS Code loads its text editor with the first source it shows, here a code file Kevin looked at before. */
  describe('Opened after a code file', () => {
    beforeEach(async () => {
      await row(page, 'src').click({ timeout: START_MS });
      await row(page, 'main.ts').click({ timeout: START_MS });
      await source(page, 'return greeting;').waitFor({ timeout: START_MS });
      await row(page, 'README.md').click({ timeout: START_MS });
      await until(() => rendered(page, 'Top readme.'), START_MS);
      await calm(page);
    }, 60_000);

    /** Kevin sometimes needs its raw text (#1629). */
    test('A button puts its source in its place', async () => {
      await page.getByRole('button', { name: 'Reopen as source file' }).click();
      await source(page, '# Demo repo').waitFor();
      expect((await addressOf(page)).pathname).toBe('/files/README.md');
      expect(await stayed(page)).toBe(true);
    });
  });

  /** Main has moved, and nothing in the tab says so until its tree is refreshed, which brings in main's new file. */
  describe('Closed, with main moved and the tree refreshed since', () => {
    beforeEach(async () => {
      await page.getByRole('button', { name: /^Close/ }).click();
      toMain(site().cwd, {
        'new.txt': 'brand new\n',
        'README.md': '# Demo repo\n\nMain moved.\n',
      });
      await page.locator('.explorer-folders-view').hover();
      await page.getByRole('button', { name: 'Refresh Explorer' }).click();
      await row(page, 'new.txt').waitFor({ timeout: START_MS });
    }, 60_000);

    /** Main moves several times an hour, and the tab once went on showing what it held when it first loaded (#2267). */
    test("Shows main's new text when it is opened again after a refresh", async () => {
      await row(page, 'README.md').click();
      await expect
        .poll(() => rendered(page, 'Main moved.'), { timeout: timeLeft() })
        .toBe(true);
    });
  });
});
