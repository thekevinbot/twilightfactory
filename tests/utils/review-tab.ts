import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Page } from 'playwright-core';
import { beforeEach } from 'vitest';
import { openPage } from './browser.ts';
import { SOON_MS } from './mod-tab.ts';
import { git } from './train-git.ts';

export interface Flag {
  target?: 'pr' | 'commit' | 'file';
  commit?: string;
  file?: string;
  line?: number;
  level: number;
  comment: string;
  source?: string;
  // By Kevin, on 1 December.
  reviewed?: boolean;
  // Images beside it, by name.
  images?: Record<string, Buffer>;
}

// Writes a flag as an agent does, without committing it.
export const writeFlag = (
  cwd: string,
  hash: string,
  { images = {}, reviewed, ...fields }: Flag,
) => {
  const dir = path.join(cwd, '.tf/review', hash);
  mkdirSync(dir, { recursive: true });
  // A JSON string or number is a TOML one too.
  const lines = Object.entries({ target: 'pr', ...fields }).map(
    ([key, value]) => `${key} = ${JSON.stringify(value)}`,
  );
  writeFileSync(
    path.join(dir, 'comment.toml'),
    [
      ...lines,
      'created = 2026-12-07T11:30:00Z',
      ...(reviewed ? ['[reviewed]', 'by = "Kevin"', 'on = 2026-12-01'] : []),
      '',
    ].join('\n'),
  );
  for (const [name, bytes] of Object.entries(images)) {
    writeFileSync(path.join(dir, name), bytes);
  }
};

// Puts the flags on main, where a merged pull request leaves them.
export const landFlags = (cwd: string, flags: Record<string, Flag>) => {
  for (const [hash, flag] of Object.entries(flags)) {
    writeFlag(cwd, hash, flag);
  }
  git(cwd, 'add', '.tf');
  git(cwd, 'commit', '-q', '-m', 'flags');
  git(cwd, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
};

export const cardOf = (page: Page) => page.locator('#reviews article.card');

// The review tab in a page of its own, on the card a link to `hash` names, else the first.
export const openReview = async (url: string, hash = '') => {
  const { page } = await openPage(new URL(`#${hash}`, url).href);
  await cardOf(page).waitFor({ timeout: 20_000 });
  page.setDefaultTimeout(SOON_MS);
  return page;
};

// Opens the review tab at a card before each test, so its load doesn't count against the test's second.
export const openedReview = (url: () => string, hash: string) => {
  let page: Page;
  beforeEach(async () => {
    page = await openReview(url(), hash);
  }, 60_000);
  return () => page;
};
