/** /clear starts a new session in the same Claude Code, with everything tf's mod remembered gone (#927). */
import type { Locator } from 'playwright-core';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { storedWorld } from '../../../utils/agent-world.ts';
import { openPage } from '../../../utils/browser.ts';
import {
  claudePerTest,
  gone,
  openIssue,
  shown,
} from '../../../utils/claude.ts';
import { answerModel } from '../../../utils/model.ts';
import { serveWebPane } from '../../../utils/web-pane.ts';

const HOOK_MS = 60_000;
const SAID = 'Said before the clear';
const ROW = '#91 Newest issue';

/** Kevin has said something in the chat, and the pane shows main and one issue. Nothing changes on GitHub. */
describe('After /clear', () => {
  const claude = claudePerTest({
    modelDelayMs: 0,
    world: storedWorld(openIssue(91, 'Newest issue')),
  });
  beforeEach(async () => {
    const { github, term } = claude();
    await answerModel(github.token, { has: SAID }, 'Heard you.');
    await answerModel(
      github.token,
      { has: 'Said after it', without: SAID },
      'Only me.',
    );
    await shown(term.getByText(ROW), HOOK_MS / 2);
    term.submit(SAID);
    await shown(term.getByText('Heard you.'), HOOK_MS / 2);
  }, HOOK_MS);

  /** No change on GitHub brings the pane back by itself, so the mod has to ask tf for its state again (#927, #1714). */
  test('the pane still shows main and the issues', {
    tags: ['real'],
  }, async () => {
    const { term } = claude();
    term.submit('/clear');
    await gone(term, 'Heard you.');
    // The old pane stays up for a moment after the chat empties. The new session's first answer comes after it.
    term.submit('Said after it');
    await shown(term.getByText('Only me.'));
    await shown(term.getByText(ROW));
    await shown(term.getByText(/🟢\s+passing/));
  });

  /** The new session must get the mod's command too, or a closed pane could not be opened again (#929). */
  test('/twilightfactory still opens the pane', async () => {
    const { term } = claude();
    term.submit('/clear');
    await gone(term, 'Heard you.');
    term.submit('/twilightfactory');
    await shown(term.getByText('tf pane opened'));
  });
});

/** The review page is open in a browser, showing what Kevin said in the terminal. */
describe("After /clear, the review site's chat", () => {
  const claude = claudePerTest({ modelDelayMs: 0 });
  let chat: Locator;
  let site: Awaited<ReturnType<typeof serveWebPane>>;
  const said = (text: string) =>
    chat.locator('.message.user', { hasText: text });

  beforeEach(async () => {
    const { cwd, env, term } = claude();
    site = await serveWebPane({ cwd, env });
    const { page } = await openPage(site.url);
    chat = page.getByRole('complementary', { name: 'chat' });
    await chat.getByRole('textbox').waitFor();
    term.submit(SAID);
    await said(SAID).waitFor();
    // Typed during a turn, /clear waits for its end.
    await shown(term.getByText('Done.'), HOOK_MS / 2);
  }, HOOK_MS);
  afterEach(() => site.stop());

  /** Left on the old transcript, the page would show a chat Kevin has left (#2266). */
  test('drops the old session', async () => {
    claude().term.submit('/clear');
    await said(SAID).waitFor({ state: 'detached' });
  });

  /** The page has let go of the old session, and Kevin has said nothing yet. */
  describe('once the old session is gone', () => {
    beforeEach(async () => {
      claude().term.submit('/clear');
      await said(SAID).waitFor({ state: 'detached' });
    }, HOOK_MS);

    /** Without the new session, the page would show none of what he says next (#2266). */
    test('shows the new one', async () => {
      claude().term.submit('Said after it');
      await said('Said after it').waitFor();
      expect(await said(SAID).count()).toBe(0);
    });
  });
});
