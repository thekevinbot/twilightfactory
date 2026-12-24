/**
 * The review site's address is enough to act from it (#3228). tf once took a write only from a page opened through a
 * link with a key, so a page at the plain address, or at another name for the same machine, failed every action
 * (#2148). What stays is the check that a write doesn't come from another site's page.
 */
import { describe, expect, test } from 'vitest';
import { reviewSite } from '../../../utils/mod-tab.ts';

const site = reviewSite({});

const settings = () => new URL('api/settings', site().url);
const saved = async () => (await fetch(settings())).json();

// Saves the setting `key`, as a page at `origin` does. Without one, as a command does.
const write = async (key: string, origin?: string) => {
  const url = settings();
  url.search = `key=${key}&value=1`;
  const { status } = await fetch(url, {
    method: 'POST',
    headers: origin ? { origin } : {},
  });
  return status;
};

/** A write asks for no key and no cookie, whichever way it comes. A saved setting stands for every action. */
describe('A write to the review site', () => {
  /** The page names itself as the origin of its writes, and a command names none (#3228). */
  test('goes through from its own page, and from no page', async () => {
    expect(await write('page', new URL(site().url).origin)).toBe(200);
    expect(await write('plain')).toBe(200);
    expect(await saved()).toMatchObject({ page: 1, plain: 1 });
  });

  /** Any page Kevin has open could otherwise close his issues or start his agents, as his browser reaches the site. */
  test('is refused from a page on another site, and changes nothing', async () => {
    expect(await write('stranger', 'http://elsewhere.example')).toBe(403);
    expect(await saved()).not.toHaveProperty('stranger');
  });
});
