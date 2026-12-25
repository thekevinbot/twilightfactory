/**
 * Scrolling up in the chat asks tf for the turns before the oldest one on the page (#2214). A session's transcript is
 * Claude Code's own file, so tf can find it gone, and any page can ask for a place that is none (#3396).
 */
import { beforeAll, expect, test } from 'vitest';
import { sharedChat } from '../../../utils/chat-site.ts';
import { until } from '../../../utils/until.ts';

const chat = sharedChat();

const earlier = async (before: string) => {
  const url = new URL(`api/chat/earlier?before=${before}`, chat.url());
  const answer = await fetch(url);
  return [answer.status, await answer.json()];
};

// tf has no transcript to read until the session's relay has reached it.
beforeAll(async () => {
  await until(async () => (await earlier('0'))[0] === 200);
}, 60_000);

/**
 * A place in the transcript is a count of bytes. An empty answer to any other would tell the page it has reached the
 * session's start (#2214).
 */
test.each(['-1', '1.5', 'soon'])('It refuses to read from %s', async before => {
  expect(await earlier(before)).toEqual([400, { turns: [] }]);
});

/** Claude Code deletes old transcripts. The page takes an empty answer for the session's start, and stops asking (#2214). */
test('It has no more turns once the transcript is gone', async () => {
  chat.session().forget();
  expect(await earlier('10')).toEqual([200, { turns: [] }]);
});
