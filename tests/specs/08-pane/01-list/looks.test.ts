/**
 * How a row of the pane's list looks as its issue changes: the colours of its dot (#992), the icon a closed issue fades
 * out with (#914), the mark while a key's action is under way (#1070), and sub-issues in a narrow pane (#2163).
 */
import { rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect as expectTerminal } from 'curtaincall-cli';
import { beforeEach, describe, expect, test } from 'vitest';
import {
  agentAtWork,
  agentWorld,
  modWithCli,
  storedWorld,
} from '../../../utils/agent-world.ts';
import {
  claudePerTest,
  gone,
  openIssue,
  repo,
  sharedClaude,
  shown,
} from '../../../utils/claude.ts';
import { takeKeys } from '../../../utils/pane.ts';
import { mainRun } from '../../../utils/store.ts';
import { openPull } from '../../../utils/train.ts';

const HOOK_MS = 60_000;

// Claude Code's dark theme, drawn in truecolor.
const WARNING = 'ffc107';
const SUCCESS = '4eba65';
const SUGGESTION = 'b1b9f9';

/** Tests run on main, tf has asked Kevin a question on #90, and #90 blocks #89 and #88, which has a pull request. */
describe('The icon and dot of a waiting issue', () => {
  const claude = sharedClaude({
    env: { COLORTERM: 'truecolor' },
    world: storedWorld({
      'runs/2.json': mainRun(2, 'a'.repeat(40), {
        status: 'in_progress',
        conclusion: null,
      }),
      ...openIssue(90, 'Open since last week', {
        comments: [
          {
            id: 1,
            kind: 'comment',
            author: 'thekevinbot',
            body: 'Which one?\n\n<!-- tf:asked -->',
            url: `https://github.com/${repo}/issues/90#issuecomment-1`,
            createdAt: '2026-12-14T01:00:00Z',
          },
        ],
      }),
      ...openIssue(89, 'Waits its turn', { blockedBy: 1, blockers: [90] }),
      ...openIssue(88, 'Already done', { blockedBy: 1, blockers: [90] }),
      'pull-requests/97.json': openPull(repo, 97, 'issue-88', 'b'.repeat(40), {
        fixes: [88],
      }),
    }),
    started: term => shown(term.getByText('#90 Open since')),
  });

  /** A blocked issue waits by design, so it must not look like one waiting for pickup. A pull request says more (#2165). */
  test('A blocked issue has 🚧 and an empty dot, unless it has a pull request', async () => {
    const { term } = claude();
    await shown(term.getByText(/🚧 +◯ +#89 Waits its turn/));
    await shown(term.getByText(/🏷️? +● +#88 Already done/));
  });

  /** An issue that waits on Kevin stands out as a warning; tests running on main is healthy, so it reads as success (#992). */
  test('The dot is a warning on an issue that needs Kevin, and a success on the status while tests run', async () => {
    const { term } = claude();
    await shown(term.getByText(/🙋 +● #90 Open since last week/));
    await expectTerminal(term.getByText(/●(?= #90 Open since)/)).toHaveFgColor(
      WARNING,
    );
    await expectTerminal(
      term.getByText(/●(?= tests running \(plain\))/),
    ).toHaveFgColor(SUCCESS);
  });

  /** A release waits on Kevin too, so its button stands out the same way, and steps back when there is none (#571). */
  test('The release button is a warning while a release is due', async () => {
    const { term } = claude();
    await expectTerminal(term.getByText('release due')).toHaveFgColor(WARNING);
  });
});

/** #91's agent works on, with the spinning dot held on its first frame. */
describe('The dot of an issue with an agent at work', () => {
  const claude = claudePerTest({
    modelDelayMs: 0,
    env: { COLORTERM: 'truecolor', TF_SPIN_FRAME: '0' },
    world: agentWorld,
  });
  beforeEach(() => agentAtWork(claude()), HOOK_MS);

  /** The accent blue sets it apart from both success and warning (#992). */
  test('It spins in the accent blue beside the robot', async () => {
    const { term } = claude();
    await shown(term.getByText(/🤖 +◐ #91 Fix the thing/));
    await expectTerminal(term.getByText(/◐(?= #91 Fix the)/)).toHaveFgColor(
      SUGGESTION,
    );
  });
});

/** #91's agent works on, with the dot left to spin. */
describe('The moving dot of an issue with an agent at work', () => {
  const claude = claudePerTest({ modelDelayMs: 0, world: agentWorld });
  beforeEach(() => agentAtWork(claude()), HOOK_MS);

  /** It turns for as long as the agent works, so a glance tells a pane that runs from one that hangs (#992). */
  test('It turns', async () => {
    const { term } = claude();
    await shown(term.getByText(/🤖 +[◐◑] #91 Fix the thing/));
    await shown(term.getByText(/🤖 +[◓◒] #91 Fix the thing/));
  });
});

const closed = (number: number, title: string, stateReason: string) =>
  openIssue(number, title, {
    state: 'closed',
    stateReason,
    closedAt: '2026-12-14T02:00:00Z',
  });

const closing = {
  ...openIssue(42, 'Stays open'),
  ...openIssue(41, 'Gets fixed'),
  ...openIssue(40, 'Gets dropped'),
};

/** #41 closes as completed and #40 as not planned, and their rows hold before they fade. */
describe('An issue that closes', () => {
  const claude = claudePerTest({
    env: { TF_FADE_HOLD_MS: '60000' },
    world: storedWorld(closing),
  });
  beforeEach(() => shown(claude().term.getByText('#40 Gets dropped')), HOOK_MS);

  /**
   * The icon tells a fix from a close without one (#914). GitHub can lag and list the issue open again meanwhile; the
   * row must not flip back (#715).
   */
  test('Its row stays with ✅ when fixed and 🚫 when not, even when a stale read lists it open again', async () => {
    const { term, seed } = claude();
    await seed({
      ...closed(41, 'Gets fixed', 'completed'),
      ...closed(40, 'Gets dropped', 'not_planned'),
    });
    await shown(term.getByText(/✅ +● #41 Gets fixed/));
    await shown(term.getByText(/🚫 +● #40 Gets dropped/));
    // #43 is written last, so its row says the pane has drawn #41's stale read too.
    await seed({
      ...openIssue(41, 'Gets fixed'),
      ...openIssue(43, 'Filed just now'),
    });
    await shown(term.getByText('#43 Filed just now'));
    expect(term.getByText(/✅ +● #41 Gets fixed/).cells).not.toEqual([]);
  });

  /** `icebox` parks an issue that is still open, so nothing ended that a ✅ could tell of (#2248). */
  test('One that gets icebox instead goes at once, with no ✅', async () => {
    const { term, seed } = claude();
    await seed(openIssue(41, 'Gets fixed', { labels: ['icebox'] }));
    await gone(term, '#41 Gets fixed');
    expect(term.getByText('#42 Stays open').cells).not.toEqual([]);
  });
});

/** The same, with a fade short enough to see end. */
describe('The row of an issue that closed', () => {
  const claude = claudePerTest({
    env: { TF_FADE_HOLD_MS: '200', TF_FADE_MS: '100' },
    world: storedWorld(closing),
  });
  beforeEach(() => shown(claude().term.getByText('#40 Gets dropped')), HOOK_MS);

  /** It goes by itself once it has faded, and the open issues stay (#914). */
  test('It leaves the list when its fade ends', async () => {
    const { term, seed } = claude();
    await seed(closed(41, 'Gets fixed', 'completed'));
    await shown(term.getByText(/✅ +● #41 Gets fixed/));
    await gone(term, '#41 Gets fixed');
    expect(term.getByText('#42 Stays open').cells).not.toEqual([]);
  });
});

const HELD = '.git/close-held';

/** A `tf close` that waits for as long as the test holds it. */
describe('A row whose issue is being closed', () => {
  const claude = claudePerTest({
    env: { COLORTERM: 'truecolor', TF_SPIN_FRAME: '0' },
    plugin: modWithCli(`
      import { existsSync } from 'node:fs';
      while (process.argv[2] === 'close' && existsSync('${HELD}')) {
        await new Promise(resolve => setTimeout(resolve, 10));
      }
    `),
    world: storedWorld(openIssue(91, 'Fix the thing')),
  });
  beforeEach(async () => {
    const { cwd, term } = claude();
    writeFileSync(path.join(cwd, HELD), '');
    await shown(term.getByText('#91 Fix the thing'));
    await takeKeys(term, '#91 Fix the thing');
  }, HOOK_MS);

  /** x can take seconds to reach GitHub, so the row says at once that it was pressed, and stops once the close lands (#1070). */
  test('x marks it before anything is closed, and the mark clears once the close lands', async () => {
    const { cwd, github, term } = claude();
    const closes = async () =>
      (await github.requests()).filter(
        ({ method, absoluteUrl, body }) =>
          method === 'PATCH' &&
          absoluteUrl.endsWith('/issues/91') &&
          body.includes('"closed"'),
      ).length;
    const busy = /◐(?= +#91 Fix the thing)/;
    term.write('x');
    await shown(term.getByText(busy));
    await expectTerminal(term.getByText(busy)).toHaveFgColor(WARNING);
    expect(await closes()).toBe(0);
    rmSync(path.join(cwd, HELD));
    await expect.poll(closes, { interval: 10 }).toBe(1);
    await gone(term, busy);
  });
});

/** Epic #120 in 38 columns, too few for either sub-issue's title. There Claude Code only opens the pane when asked. */
describe('Sub-issues in a narrow pane', () => {
  const claude = claudePerTest({
    columns: 38,
    world: storedWorld({
      ...openIssue(120, 'Nest the pane'),
      ...openIssue(121, 'A first child whose title is far too long for it', {
        parent: 120,
      }),
      ...openIssue(122, 'Another child with a title that has to be cut short', {
        parent: 120,
      }),
    }),
    started: async term => {
      await shown(term.getByText(/Claude Code v\d/));
      term.submit('/twilightfactory');
      await shown(term.getByText('#120'));
    },
  });
  beforeEach(async () => {
    await takeKeys(claude().term, '#120');
  }, HOOK_MS);

  /** The gap before a number shrank with a long title on some rows, so they started a column apart (#2163). */
  test("Every sub-issue's number sits two cells right of its epic's", async () => {
    const { term } = claude();
    term.write('e');
    await shown(term.getByText('#122'));
    const column = (text: string) => term.getByText(text).cells[0]?.col ?? -9;
    expect([column('#121'), column('#122')]).toEqual([
      column('#120') + 2,
      column('#120') + 2,
    ]);
  });
});
