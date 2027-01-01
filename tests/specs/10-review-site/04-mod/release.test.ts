/**
 * The mod tab's status row has the terminal's release button: it says when a release is due and cuts one at main's head
 * once Kevin confirms (#2252, #571).
 */
import type { Page } from 'playwright-core';
import { beforeEach, describe, expect, test } from 'vitest';
import { modTab } from '../../../utils/mod-tab.ts';

const TAG = 'v2026.11.01-aaaaaaa';
const BUTTON = '[data-action=release]';

const button = (page: Page) => page.locator(BUTTON);
const toast = (page: Page) => page.locator('.mod-pane .toast');

// Answers each question the page asks with the next of `answers`, and keeps its words.
const answering = (page: Page, ...answers: boolean[]) => {
  const asked: string[] = [];
  page.on('dialog', dialog => {
    asked.push(dialog.message());
    void (answers.shift() ? dialog.accept() : dialog.dismiss());
  });
  return asked;
};

/** Main's head passed its tests and is 3 commits of code past the newest release. */
describe('The release button on the mod tab', () => {
  const tab = modTab(
    sha => ({
      'releases/releases.json': [
        { id: 1, tag: TAG, createdAt: '2026-11-01T00:00:00Z' },
      ],
      'release-since.json': {
        tag: TAG,
        sha,
        commits: 3,
        files: ['src/index.ts'],
      },
    }),
    `${BUTTON}:has-text("release due")`,
  );
  const releases = async () =>
    (await tab().github.requests())
      .filter(
        ({ method, absoluteUrl }) =>
          method === 'POST' && absoluteUrl.endsWith('/releases'),
      )
      .map(({ body }) => JSON.parse(body));

  /** A release can't be taken back, so nothing is posted until Kevin says yes (#571). */
  test("It asks first, and only a yes cuts the release at main's head", async () => {
    const { page, sha } = tab();
    const short = sha.slice(0, 7);
    const asked = answering(page, false, true);
    await button(page).click();
    await button(page).click();
    await toast(page).waitFor();
    const cut = await releases();
    expect(cut.map(({ target_commitish: at }) => at)).toEqual([sha]);
    const [{ tag_name: tag }] = cut;
    expect(tag).toMatch(new RegExp(`^v\\d{4}\\.\\d{2}\\.\\d{2}-${short}$`));
    const question = `3 commits since ${TAG}. Release ${short} as ${tag}?`;
    expect(asked).toEqual([question, question]);
    expect(await toast(page).textContent()).toBe(`tf: released ${tag}`);
  });

  /** GitHub takes no release, as with a token that may not cut one. */
  describe('when GitHub refuses it', () => {
    beforeEach(() => tab().github.refuseRelease(), 60_000);

    /** Kevin confirmed one, so without a word he would take it as cut (#571). */
    test("A yes says it couldn't be released and why, and the button still offers it", async () => {
      const { page, sha } = tab();
      answering(page, true);
      await button(page).click();
      await toast(page).waitFor();
      expect(await toast(page).textContent()).toMatch(
        new RegExp(
          `^tf: couldn't release v[\\d.]+-${sha.slice(0, 7)}: .*No releases today`,
        ),
      );
      expect(await button(page).textContent()).toBe('release due');
    });
  });
});

/** Main has nothing past the newest release. */
describe('The release button with no release due', () => {
  const tab = modTab(
    sha => ({
      'releases/releases.json': [
        { id: 1, tag: TAG, createdAt: '2026-11-01T00:00:00Z' },
      ],
      'release-since.json': { tag: TAG, sha, commits: 0, files: [] },
    }),
    BUTTON,
  );

  /** The button is always there, so a press on it must say why nothing happens (#2252). */
  test('A press says so and asks nothing', async () => {
    const { page } = tab();
    const asked = answering(page);
    expect(await button(page).textContent()).toBe('release');
    await button(page).click();
    await toast(page).waitFor();
    expect(await toast(page).textContent()).toBe('tf: no release due');
    expect(asked).toEqual([]);
  });
});
