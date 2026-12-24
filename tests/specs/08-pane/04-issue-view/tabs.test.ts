/** An issue opened from the pane's list: its tabs, what each shows, and the ways between them (#939). */
import { beforeEach, describe, expect, test } from 'vitest';
import { modWithCli, storedWorld } from '../../../utils/agent-world.ts';
import {
  claudePool,
  openIssue,
  repo,
  rung,
  shown,
} from '../../../utils/claude-pool.ts';
import { click, KEY, press, takeKeys } from '../../../utils/pane.ts';
import { openPull } from '../../../utils/train.ts';

const ROW = '#91 Draw markdown';
const BYLINE = 'thekevinbot · bug';
const BODY = 'Last line of the body';
const ISSUE_URL = `https://github.com/${repo}/issues/91`;
const PR_URL = `https://github.com/${repo}/pull/95`;
const PR_BODY = 'The pane draws markdown now';
const DIFF_LINE = '+export const draw = markdown;';

const issue = openIssue(91, 'Draw markdown', {
  body: BODY,
  labels: ['bug'],
  comments: [
    {
      id: 2,
      author: 'thekevinscott',
      body: 'Looks right to me',
      createdAt: '2026-11-02T00:00:00Z',
    },
  ],
});

// #91 with pull request #95 open on its branch: one file, two lines added and one removed.
const inReview = {
  ...issue,
  'pull-requests/95.json': openPull(repo, 95, 'issue-91', 'a'.repeat(40), {
    body: PR_BODY,
    fixes: [91],
    comments: [
      {
        id: 1,
        kind: 'comment',
        author: 'thekevinscott',
        body: 'Merge it once main is green',
        createdAt: '2026-12-14T01:00:00Z',
      },
    ],
    files: [
      {
        path: 'src/draw.ts',
        additions: 2,
        deletions: 1,
        patch: `@@ -1 +1,2 @@\n-export const draw = String;\n${DIFF_LINE}\n+export const wide = 1;`,
      },
    ],
  }),
};

type Claude = ReturnType<ReturnType<typeof claudePool>>;

// Opens #91 and waits for `loaded`, which `tf issue` takes a Node start to answer.
const open = async ({ term }: Claude, loaded: string) => {
  await shown(term.getByText(ROW), 30_000);
  await takeKeys(term, ROW);
  term.write(KEY.enter);
  await shown(term.getByText(loaded), 30_000);
};

const rowOf = ({ term }: Claude, text: string) =>
  term.getByText(text).cells[0]?.row;

/** #91's pull request #95 is open and no agent is on it, so it has three tabs: the issue, the pull request and the diff. */
describe('An issue with a pull request', () => {
  const claude = claudePool({ tests: 4, world: storedWorld(inReview) });
  beforeEach(async () => {
    await open(claude(), BODY);
    // Claude Code ignores clicks for 300 ms after a view mounts, which shows on no screen.
    await new Promise(resolve => {
      setTimeout(resolve, 400);
    });
  }, 60_000);

  /**
   * The tabs share a row with the way back to save a line of a short pane, with a rule under them (#1018). The diff's size
   * shows before Kevin opens it (#1101). With no agent there is no log to show. The issue's title, byline and URL come
   * under the tabs (#994, #1091), and the pull request's URL waits on its own tab (#993). Comments follow the body, each
   * with who wrote it and when.
   */
  test('It opens on the issue, under a row of tabs', () => {
    const { term } = claude();
    const [back] = term.getByText('Esc back').cells;
    if (!back) {
      throw new Error('no Esc back');
    }
    const rows = term
      .getBuffer()
      .slice(back.row, back.row + 5)
      .map(row => row.slice(back.col).join(''));
    expect(rows).toEqual([
      expect.stringMatching(
        /^Esc back {2}1: Issue {2}2: PR #95 {2}3: Diff \+2 −1\s/,
      ),
      expect.stringMatching(/^─{70}/),
      expect.stringContaining(ROW),
      expect.stringContaining(BYLINE),
      expect.stringContaining(ISSUE_URL),
    ]);
    const comment = rowOf(claude(), 'thekevinscott 2026-11-02') ?? 0;
    expect(comment).toBeGreaterThan(
      rowOf(claude(), BODY) ?? Number.POSITIVE_INFINITY,
    );
    expect(rowOf(claude(), 'Looks right to me')).toBeGreaterThan(comment);
    expect(term.getByText('Agent log').cells).toEqual([]);
    expect(term.getByText(PR_URL).cells).toEqual([]);
  });

  /** Each tab shows only its own content: the issue's byline over a pull request would describe the wrong thing (#994). */
  test('Its number keys show the pull request with its comments, the diff, and the issue again', async () => {
    const { term } = claude();
    term.write('2');
    await shown(term.getByText(PR_BODY));
    await shown(term.getByText(PR_URL));
    await shown(term.getByText('Merge it once main is green'));
    expect(term.getByText(BYLINE).cells).toEqual([]);
    expect(term.getByText(BODY).cells).toEqual([]);
    term.write('3');
    await shown(term.getByText(DIFF_LINE));
    expect(term.getByText(PR_BODY).cells).toEqual([]);
    term.write('1');
    await shown(term.getByText(BODY));
    expect(term.getByText(DIFF_LINE).cells).toEqual([]);
  });

  /** Arrows do what the number keys do (#1019). Right stops on the last tab: had it wrapped, Left would leave the view. */
  test('Right and Left step through the tabs, and Right stays on the last', async () => {
    const { term } = claude();
    term.write(KEY.right);
    await shown(term.getByText(PR_BODY));
    term.write(KEY.right);
    await shown(term.getByText(DIFF_LINE));
    await press(term, KEY.right, KEY.left);
    await shown(term.getByText(PR_BODY));
    term.write(KEY.left);
    await shown(term.getByText(BODY));
  });

  /** The hint looks like a control, so it works as one (#874). */
  test('A click on "Esc back" goes back to the list', async () => {
    const { term } = claude();
    click(term, 'Esc back');
    await expect
      .poll(() => term.getByText('Esc back').cells, { interval: 10 })
      .toEqual([]);
    expect(term.getByText(BODY).cells).toEqual([]);
    await shown(term.getByText(ROW));
  });
});

/** #91 has neither a pull request nor an agent. */
describe('An issue nobody has started on', () => {
  const claude = claudePool({ tests: 1, world: storedWorld(issue) });
  beforeEach(() => open(claude(), BODY), 60_000);

  /** What Kevin most likely wants next is an agent, so one Enter starts it (#657). A pull request it lacks gets no tab (#937). */
  test('It opens with the ring on start agent, and has no pull request to show', async () => {
    const { term } = claude();
    await rung(term.getByText('start agent'));
    expect(term.getByText('PR #').cells).toEqual([]);
    expect(term.getByText('Diff').cells).toEqual([]);
    expect(term.getByText('/pull/').cells).toEqual([]);
  });
});

/** `tf issue`, which reads one issue for the view, never answers. */
describe('An issue still loading', () => {
  const claude = claudePool({
    tests: 1,
    world: storedWorld(inReview),
    plugin: modWithCli(
      "if (process.argv[2] === 'issue') { await new Promise(resolve => setTimeout(resolve, 600_000)); }",
    ),
  });
  beforeEach(() => open(claude(), '#91 loading…'), 60_000);

  /** The pane's list already knows the pull request, so its tab needn't wait (#1017). */
  test('Its tabs show before the issue does', () => {
    const top = rowOf(claude(), 'Esc back');
    expect(top).toBeDefined();
    expect(rowOf(claude(), 'PR #95')).toBe(top);
    expect(claude().term.getByText(BODY).cells).toEqual([]);
  });
});
