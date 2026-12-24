/** The status row on top of the pane: main's state, and the review and release buttons beside it (#571). */
import { readdirSync, readFileSync, readlinkSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, test } from 'vitest';
import { FULL_WIDTH } from '../../../config.ts';
import { storedWorld } from '../../../utils/agent-world.ts';
import {
  claudePool,
  openIssue,
  rung,
  shown,
  unrung,
} from '../../../utils/claude-pool.ts';
import { until } from '../../../utils/delivery.ts';
import { KEY, press, takeKeys } from '../../../utils/pane.ts';

const NEWEST = '#91 Newest issue';
const OLDER = '#90 Older issue';
const REVIEW = /review(?= +release)/;
const RELEASE = 'release due';

const ADDRESS = /http:\/\/localhost:\d+\//;

type Term = ReturnType<ReturnType<typeof claudePool>>['term'];

const world = storedWorld({
  ...openIssue(91, 'Newest issue'),
  ...openIssue(90, 'Older issue', { createdAt: '2026-12-07T00:00:00Z' }),
});

/** The pane sits beside the transcript, so its left edge moves with the terminal's width. */
describe.each([FULL_WIDTH, 200])('At %i columns', columns => {
  const claude = claudePool({ tests: 1, columns, world });
  beforeEach(async () => {
    const { term } = claude();
    await shown(term.getByText(OLDER), 30_000);
    await shown(term.getByText(RELEASE), 5000);
  }, 60_000);

  /** Each button keeps its place whatever main's state says, so Kevin finds it without reading (#846). The robot and settings buttons sit right of release (#1239). The rule sets the row apart and costs the list no row (#1105). */
  test('It has the state left, review centered and release right, above a rule and the whole list', () => {
    const { term } = claude();
    const [state] = term.getByText('🟢').cells;
    const review = term.getByText(REVIEW).cells;
    const release = term.getByText(RELEASE).cells;
    const row = state?.row ?? Number.NaN;
    const left = state?.col ?? Number.NaN;
    const right = (release.at(-1)?.col ?? Number.NaN) + 1;
    const before = (review[0]?.col ?? Number.NaN) - left;
    const after = right - (review.at(-1)?.col ?? Number.NaN) - 1;
    expect([review[0]?.row, release[0]?.row]).toEqual([row, row]);
    expect(right).toBeGreaterThan(columns - 10);
    expect(Math.abs(before - after)).toBeLessThanOrEqual(1);
    const rowOf = (text: string | RegExp) => term.getByText(text).cells[0]?.row;
    expect(rowOf(/─{40,}/)).toBe(row + 1);
    expect(rowOf(/Issue(?= +PR)/)).toBe(row + 2);
    expect(rowOf(NEWEST)).toBe(row + 3);
    expect(rowOf(OLDER)).toBe(row + 4);
  });
});

/** The ring, the highlighted item the keys act on, starts on the newest issue. */
describe('The keys on the status row', () => {
  const claude = claudePool({ tests: 1, world });
  beforeEach(async () => {
    const { term } = claude();
    await shown(term.getByText(OLDER), 30_000);
    await shown(term.getByText(RELEASE), 5000);
    await takeKeys(term, NEWEST);
  }, 60_000);

  /** Every button is in reach without a mouse (#954). The ring is one highlight: the row it left and the other buttons have none (#1068). */
  test('Up from the first issue rings the status, and Right and Left walk the buttons', async () => {
    const { term } = claude();
    const stops = [NEWEST, 'passing', REVIEW, RELEASE, '⚙'];
    const only = async (key: string, to: string | RegExp) => {
      term.write(key);
      await rung(term.getByText(to));
      for (const stop of stops) {
        if (stop !== to) {
          await unrung(term.getByText(stop));
        }
      }
    };
    await only(KEY.up, 'passing');
    await only(KEY.right, REVIEW);
    await only(KEY.right, RELEASE);
    await only(KEY.left, REVIEW);
    await only(KEY.left, 'passing');
  });
});

const addressIn = (term: Term) => term.getByText(ADDRESS);

// For a hook: Enter on the review button, and the review site has started.
const openReview = async (term: Term) => {
  await shown(term.getByText(OLDER), 30_000);
  await takeKeys(term, NEWEST);
  await press(term, KEY.up, KEY.right);
  await rung(term.getByText(REVIEW));
  term.write(KEY.enter);
  await shown(addressIn(term), 15_000);
};

/** Enter on the review button has opened the review: the hook waits for the review site to start. */
describe('The review button', () => {
  const claude = claudePool({ tests: 3, world });
  const address = () => addressIn(claude().term);
  beforeEach(() => openReview(claude().term), 60_000);

  /** The site runs on this machine, so the pane shows its address to open (#1810). The ring starts on the way back, so Enter twice is there and back (#2810). */
  test("It shows the review site's address in place of the list, and Enter goes back", async () => {
    const { term } = claude();
    expect(term.getByText(NEWEST).cells).toEqual([]);
    await rung(term.getByText('← back'));
    term.write(KEY.enter);
    await shown(term.getByText(NEWEST));
    expect(address().cells).toEqual([]);
  });

  /** Left means back in an issue, but here it would lose the address, or the whole pane had Claude Code got it (#947). */
  test('Left leaves the review open, with the ring still on the way back', async () => {
    const { term } = claude();
    // Enter goes back only from an open review, and Down then rings the newest issue. Had Left closed it, Enter would open it again.
    await press(term, KEY.left, KEY.enter);
    await shown(term.getByText(NEWEST));
    term.write(KEY.down);
    await rung(term.getByText(NEWEST));
  });

  /** The address wraps in the pane's column, and a click opens only its first line, without the key that lets the page's chat send (#2736). */
  test('Copy link, beside the way back, copies the address and says so', async () => {
    const { term } = claude();
    term.write(KEY.right);
    await rung(term.getByText('copy link'));
    term.write(KEY.enter);
    await shown(term.getByText("tf: copied the review site's link"));
  });
});

const read = <T>(from: () => T) => {
  try {
    return from();
  } catch {
    // The process ended while it was being read.
  }
};

// The checkout's review server, found in /proc by its command and folder.
const serverIn = (cwd: string) =>
  readdirSync('/proc').find(
    pid =>
      /^\d+$/.test(pid) &&
      read(() => readFileSync(path.join('/proc', pid, 'cmdline'), 'utf8'))
        ?.split('\0')
        .includes('review-server') &&
      read(() => readlinkSync(path.join('/proc', pid, 'cwd'))) === cwd,
  );

const answers = (url: string) =>
  fetch(url).then(
    ({ ok }) => ok,
    () => false,
  );

/** The review site's server is killed under an open review, as a reload of the mod once did. */
describe('A review server that dies', () => {
  const claude = claudePool({ tests: 1, world });
  let url = '';
  let killed: string | undefined;
  let down = false;
  beforeEach(async () => {
    const { cwd, term } = claude();
    await openReview(term);
    url =
      term
        .getBuffer()
        .map(row => ADDRESS.exec(row.join(''))?.[0])
        .find(Boolean) ?? '';
    killed = serverIn(cwd);
    process.kill(Number(killed), 'SIGKILL');
    down = await until(async () => !(await answers(url)), 5000);
    await until(() => answers(url), 30_000);
  }, 60_000);

  /** Kevin had the address open, and the site refused every connection until he restarted Claude Code (#2766). */
  test('Comes back at the address the pane still shows', async () => {
    const { cwd, term } = claude();
    expect(down).toBe(true);
    expect(await answers(url)).toBe(true);
    expect(serverIn(cwd)).not.toBe(killed);
    await shown(addressIn(term));
  });
});
