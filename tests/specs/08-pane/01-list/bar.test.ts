/** The command bar on the pane's last row names the keys that work on the ringed issue (#978), and x and d do what it says. */
import { beforeEach, describe, expect, test } from 'vitest';
import { asked, storedWorld } from '../../../utils/agent-world.ts';
import {
  claudePerTest,
  openIssue,
  repo,
  rung,
  shown,
} from '../../../utils/claude.ts';
import { KEY, step, takeKeys } from '../../../utils/pane.ts';
import { openPull } from '../../../utils/train.ts';

const REVIEWED = '#91 Open and in review';
const ASKING = '#90 Open since last week';

/** #91, which pull request #92 closes, and #90, which #93 closes and where tf asked Kevin a question. The ring starts on #91. */
describe('The command bar', () => {
  const claude = claudePerTest({
    modelDelayMs: 0,
    world: storedWorld({
      ...openIssue(91, 'Open and in review'),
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
      'pull-requests/92.json': openPull(repo, 92, 'issue-91', 'a'.repeat(40), {
        fixes: [91],
      }),
      'pull-requests/93.json': openPull(repo, 93, 'issue-90', 'b'.repeat(40), {
        fixes: [90],
      }),
    }),
  });
  beforeEach(async () => {
    const { term } = claude();
    await shown(term.getByText(ASKING), 30_000);
    await takeKeys(term, REVIEWED);
  }, 60_000);

  /** Its place is fixed, so it doesn't move with the list's length (#1013). */
  test('It sits on the last row of the pane', () => {
    const { term } = claude();
    const [rule] = term.getByText(/^─{100,}/).cells;
    // The pane keeps its own last row, beside the transcript's footer, for itself.
    expect(term.getByText('x close').cells[0]?.row).toBe(
      (rule?.row ?? Number.NaN) - 2,
    );
  });

  /** Up from the first issue puts the ring on main's status. */
  describe('with the ring off the list', () => {
    beforeEach(async () => {
      const { term } = claude();
      await step(term, KEY.up, term.getByText('passing'));
    }, 60_000);

    /** It would name keys that do nothing there (#1013). */
    test('It is gone', async () => {
      await expect
        .poll(() => claude().term.getByText('x close').cells, { interval: 10 })
        .toEqual([]);
    });
  });

  /** Closing only the issue would leave its pull request open to land (#1057). */
  test('x closes the issue and the pull request that closes it', async () => {
    const { github, term } = claude();
    term.write('x');
    const closed = async () =>
      (await github.requests())
        .filter(
          ({ method, body }) =>
            method === 'PATCH' && body.includes('"state":"closed"'),
        )
        .map(({ absoluteUrl }) => absoluteUrl.split(repo)[1])
        .toSorted();
    await expect
      .poll(closed, { interval: 10 })
      .toEqual(['/issues/91', '/pulls/92']);
  });

  /** The session can then explain the question in place, so its prompt links the issue and its pull request (#1167). */
  test('Only a row where tf asked Kevin offers d, which has the session explain the question', async () => {
    const { term } = claude();
    expect(term.getByText('d discuss').cells).toEqual([]);
    term.write(KEY.down);
    await rung(term.getByText(ASKING));
    await shown(term.getByText('d discuss'));
    term.write('d');
    await expect
      .poll(() => asked(claude(), `https://github.com/${repo}/issues/90`), {
        interval: 10,
      })
      .toBeGreaterThan(0);
    expect(
      await asked(claude(), `https://github.com/${repo}/pull/93`),
    ).toBeGreaterThan(0);
  });
});
