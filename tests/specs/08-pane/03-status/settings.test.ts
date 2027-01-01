/**
 * The settings button at the status row's right end opens a popover of tf's settings, so Kevin changes them without
 * editing a file (#1004, #950).
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { beforeEach, describe, expect, test } from 'vitest';
import { storedWorld } from '../../../utils/agent-world.ts';
import {
  claudePerTest,
  gone,
  openIssue,
  rung,
  shown,
  unrung,
} from '../../../utils/claude.ts';
import { KEY, press, step, takeKeys } from '../../../utils/pane.ts';
import { viewTakesInput } from '../../../utils/claude-deaf.ts';

const NEWEST = '#91 Newest issue';
// Long enough to reach under the popover.
const UNDER = `#90 ${'long title '.repeat(12)}`.trim();
const LAST = '#87 Issue 87';
const BUTTON = '⚙';
const CLOSE = 'Esc close';
const BACKSPACE = '\x7f';

const stateFile = (cwd: string) =>
  path.join(cwd, '.twilightfactory/state.json');

const savedIn = async (cwd: string) =>
  JSON.parse(await readFile(stateFile(cwd), 'utf8').catch(() => '{}'));

// A checkout with `settings` saved, or none ever set.
const world = (settings?: Record<string, unknown>) => async () => {
  const made = await storedWorld({
    ...openIssue(91, 'Newest issue'),
    ...openIssue(90, UNDER.slice(4), { createdAt: '2026-12-07T00:00:00Z' }),
    ...openIssue(89, 'Issue 89', { createdAt: '2026-12-06T00:00:00Z' }),
    ...openIssue(88, 'Issue 88', { createdAt: '2026-12-05T00:00:00Z' }),
    ...openIssue(87, 'Issue 87', { createdAt: '2026-12-04T00:00:00Z' }),
  })();
  if (settings) {
    await mkdir(path.dirname(stateFile(made.cwd)), { recursive: true });
    await writeFile(stateFile(made.cwd), JSON.stringify(settings));
  }
  return made;
};

type Claude = ReturnType<ReturnType<typeof claudePerTest>>;

// Up from the first issue to the status, then right past review, release and the robot. Each key waits for the last one's
// ring: on a busy box Claude Code drops arrows sent at a held key's pace.
const STOPS = ['passing', /review(?= +release)/, /release due/, '🤖', BUTTON];
const ringButton = async ({ term }: Claude) => {
  await shown(term.getByText(LAST));
  await takeKeys(term, NEWEST);
  for (const stop of STOPS) {
    await step(
      term,
      stop === 'passing' ? KEY.up : KEY.right,
      term.getByText(stop),
    );
  }
};

const open = async (claude: Claude, first: string | RegExp) => {
  await ringButton(claude);
  claude.term.write(KEY.enter);
  await rung(claude.term.getByText(first), 5000);
  await viewTakesInput();
};

/** One setting saved, a text, and the ring on the button. */
describe('The settings button', () => {
  const claude = claudePerTest({ world: world({ theme: 'light' }) });
  beforeEach(() => ringButton(claude()), 60_000);

  /** The list must not jump under his eyes, as with the status menu (#950). Escape is the way out. */
  test('Enter on it lists each setting over the issues, which stay put, and Escape closes it and rings the button', async () => {
    const { term } = claude();
    const rowOf = (text: string) => term.getByText(text).cells[0]?.row;
    const before = rowOf(LAST);
    term.write(KEY.enter);
    await rung(term.getByText('theme'));
    await shown(term.getByText('light'));
    expect(rowOf(LAST)).toBe(before);
    term.write(KEY.escape);
    await rung(term.getByText(BUTTON));
    // The ring moves a moment before the popover goes.
    await gone(term, CLOSE);
  });
});

/** Auto-pickup, tf starting agents on open issues by itself, has never been set in this checkout. */
describe('A setting that is on or off', () => {
  const claude = claudePerTest({ world: world() });
  beforeEach(() => open(claude(), /(?<=━ )off/), 60_000);

  /** It is listed before it is ever set, or Kevin couldn't find it (#1084). The row covers the long title beneath, with the toggle at the right edge (#1452). */
  test('It shows as a toggle at the right edge, and Enter turns it on and saves it', async () => {
    const { term, cwd } = claude();
    await shown(term.getByText(/│auto-pickup {5,}◯━ off│/));
    term.write(KEY.enter);
    await shown(term.getByText(/│auto-pickup {5,}━● on *│/));
    expect(await savedIn(cwd)).toEqual({ 'auto-pickup': true });
  });
});

/** The popover is open on one text setting, with the keys in its field. */
describe('A setting that is text', () => {
  const claude = claudePerTest({ world: world({ theme: 'light' }) });
  beforeEach(async () => {
    await open(claude(), 'theme');
    await shown(claude().term.getByText('light'), 5000);
  }, 60_000);

  /** A field's own ring is only its cursor, so its name is drawn reversed while the keys go there, and must not stay so (#1004). */
  test('Down goes on to the next setting, and Up comes back', async () => {
    const { term } = claude();
    term.write(KEY.down);
    await rung(term.getByText(/(?<=━ )off/));
    await unrung(term.getByText('theme'));
    term.write(KEY.up);
    await rung(term.getByText('theme'));
  });

  /** Left moves within the text, not to another button, so a typo is fixed in place (#1004). */
  test('It is edited in place, and Enter saves it', async () => {
    const { term, cwd } = claude();
    await press(term, ...Array.from('light', () => BACKSPACE), ...'drk');
    await shown(term.getByText('drk'));
    await press(term, KEY.left, KEY.left, 'a');
    await shown(term.getByText('dark'));
    term.write(KEY.enter);
    await expect
      .poll(() => savedIn(cwd), { interval: 10 })
      .toEqual({ theme: 'dark' });
  });
});
