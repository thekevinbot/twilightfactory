/** The pane's list is a table: an icon, a dot, the issue with tf's latest note on it, and its pull request (#961, #980). */
import { expect as expectTerminal, type Terminal } from 'curtaincall-cli';
import { beforeEach, describe, expect, test } from 'vitest';
import { storedWorld } from '../../../utils/agent-world.ts';
import {
  claudePerTest,
  openIssue,
  repo,
  rung,
  sharedClaude,
  shown,
} from '../../../utils/claude.ts';
import { KEY, press, takeKeys } from '../../../utils/pane.ts';
import { openPull } from '../../../utils/train.ts';

const FIRST = '#93 In review';
const PLAIN = '#92 A plain issue';
const CONFLICTED = '#91 In conflict';
// The colour Claude Code's dark theme dims text to, drawn in truecolor.
const DIMMED = '999999';

const comment = (id: number, body: string, createdAt: string) => ({
  id,
  kind: 'comment',
  author: 'thekevinbot',
  body,
  url: `https://github.com/${repo}/issues/1#issuecomment-${id}`,
  createdAt,
});

const pull = (
  number: number,
  issue: number,
  fields: Record<string, unknown> = {},
) => ({
  [`pull-requests/${number}.json`]: openPull(
    repo,
    number,
    `issue-${issue}`,
    'a'.repeat(40),
    { fixes: [issue], ...fields },
  ),
});

// #93 with pull request #97, #92 with none, and #91 whose pull request #96 conflicts.
const list = {
  env: { COLORTERM: 'truecolor' },
  world: storedWorld({
    ...openIssue(93, 'In review', {
      comments: [
        comment(
          1,
          'tf started an agent.\n\n<!-- tf:start -->',
          '2026-12-14T01:00:00Z',
        ),
      ],
    }),
    ...openIssue(92, 'A plain issue', {
      comments: [
        comment(
          2,
          'tf started a new agent.\n\n<!-- tf:retry -->',
          '2026-12-14T01:00:00Z',
        ),
        comment(3, 'Any news here?', '2026-12-14T02:00:00Z'),
      ],
    }),
    ...openIssue(91, 'In conflict'),
    ...pull(97, 93, {
      autoMerge: true,
      comments: [
        comment(
          4,
          'tf pushed a fix.\n\n<!-- tf:push -->',
          '2026-12-14T03:00:00Z',
        ),
      ],
    }),
    ...pull(96, 91, { mergeable: 'conflicting' }),
  }),
  started: (term: Terminal) => shown(term.getByText(CONFLICTED), 30_000),
};

// The cells of the row that shows `text`.
const rowsOf = (screen: string[][]) => (text: string) =>
  screen.find(cells => cells.join('').includes(text)) ?? [];
// A row's text, without the border that closes it.
const line = (cells: string[]) => cells.join('').replace(/│\s*$/, '').trimEnd();

/** Three issues, as the pane first draws them. */
describe('The rows of the list', () => {
  const claude = sharedClaude(list);

  /** The icon says how an issue stands at a glance; an unclaimed one has none, and an empty dot (#961, #1011). */
  test('Each row leads with its icon and a dot, which is empty on an unclaimed issue', async () => {
    const { term } = claude();
    await shown(term.getByText(/🏷️? +● #93 In review/));
    await shown(term.getByText(/🩹 +● #91 In conflict/));
    await shown(term.getByText(/◯ #92 A plain issue/));
    expect(line(rowsOf(term.getBuffer())(PLAIN))).not.toMatch(
      /\p{Extended_Pictographic}.*◯/u,
    );
  });

  /** An issue with a pull request needs nothing yet, so its dot stays as quiet as an unclaimed one's (#1011). */
  test('It dims the dot of an unclaimed issue and of one in review', async () => {
    const { term } = claude();
    for (const dot of [/◯(?= #92 A plain)/, /●(?= #93 In review)/]) {
      await expectTerminal(term.getByText(dot)).toHaveFgColor(DIMMED);
    }
  });

  /** A header names the columns, and pull request numbers line up at the right edge under PR (#980, #996). */
  test('A header sits over the issues and their pull requests, whose numbers end each row', () => {
    const row = rowsOf(claude().term.getBuffer());
    const header = row('Issue   ');
    expect(line(header)).toMatch(/Issue {10,}PR$/);
    expect(line(row(FIRST))).toMatch(/ #97$/);
    expect(line(row(CONFLICTED))).toMatch(/ #96$/);
    expect(line(row(PLAIN))).not.toMatch(/#9[67]/);
    expect(line(header).indexOf('Issue')).toBe(row(PLAIN).indexOf('#'));
    expect(row(CONFLICTED).lastIndexOf('#')).toBe(row(FIRST).lastIndexOf('#'));
  });

  /** The latest note says what tf last did, wherever it wrote it; anyone else's comment stays out (#572). */
  test("A row ends with tf's newest comment on the issue or on its pull request", async () => {
    const { term } = claude();
    await shown(term.getByText(/#92 A plain issue +tf started a new agent\./));
    await shown(term.getByText(/#93 In review +#97 tf pushed a fix\./));
    expect(term.getByText('Any news here?').cells).toEqual([]);
    expect(term.getByText('tf started an agent.').cells).toEqual([]);
  });
});

/** The same three issues, with the ring on #93. */
describe('The rows of the list once the pane has the keys', () => {
  const claude = claudePerTest(list);
  beforeEach(() => takeKeys(claude().term, FIRST), 60_000);

  // A new issue in the list says tf's loop follows the store, so the next change is seen on its own.
  const followed = async () => {
    const { term, seed } = claude();
    await seed(openIssue(94, 'Filed just now'));
    await shown(term.getByText('#94 Filed just now'));
  };

  /** A comment on a pull request changes nothing else, so the row has to follow the comment itself (#572). */
  test('A new comment on a pull request shows in its row', async () => {
    const { term, seed } = claude();
    await followed();
    await seed(
      pull(96, 91, {
        mergeable: 'conflicting',
        comments: [
          comment(
            5,
            'tf is merging main in.\n\n<!-- tf:merge -->',
            '2026-12-14T04:00:00Z',
          ),
        ],
      }),
    );
    await shown(term.getByText(/#91 In conflict +#96 tf is merging main in\./));
  });

  /** GitHub blocks a merge without touching the pull request, so its cell has to follow the block itself (#572). */
  test('A pull request that GitHub blocks turns to stuck in its cell', async () => {
    const { term, seed } = claude();
    await followed();
    await seed({
      'merge-states.json': {
        pullRequests: [
          {
            number: 97,
            head: 'a'.repeat(40),
            mergeable: 'MERGEABLE',
            mergeStateStatus: 'BLOCKED',
            blockedSince: '2026-12-14T00:00:00Z',
          },
        ],
      },
    });
    await shown(term.getByText(/#93 In review .*#97 stuck/));
  });

  /**
   * A row has two stops, its issue and its pull request (#980). Up and down keep the column and pass over a row with no
   * pull request, so the ring never lands on an empty cell. Enter on a pull request opens it.
   */
  test('The ring moves between the two columns, and Enter on a pull request opens it', async () => {
    const { term } = claude();
    term.write(KEY.right);
    await rung(term.getByText(/#97(?=\s*│?\s*$)/m));
    await press(term, KEY.down);
    await rung(term.getByText(/#96(?=\s*│?\s*$)/m));
    await press(term, KEY.left);
    await rung(term.getByText(CONFLICTED));
    await press(term, KEY.right);
    await rung(term.getByText(/#96(?=\s*│?\s*$)/m));
    term.write(KEY.enter);
    await shown(term.getByText(`https://github.com/${repo}/pull/96`));
  });

  /** The header is no stop, so from the first row up is main's status, whichever column the ring was in (#980). */
  test('Up from the pull request on the first row goes to the status', async () => {
    const { term } = claude();
    term.write(KEY.right);
    await rung(term.getByText(/#97(?=\s*│?\s*$)/m));
    term.write(KEY.up);
    await rung(term.getByText('passing'));
    term.write(KEY.enter);
    await shown(term.getByText('trigger plain run'));
  });
});
