/** How tall the pane under the chat gets for an open issue: enough for all of a short one (#3396). */
import { beforeEach, describe, test } from 'vitest';
import { storedWorld } from '../../../utils/agent-world.ts';
import { viewTakesInput } from '../../../utils/claude-deaf.ts';
import {
  claudePerTest,
  openIssue,
  repo,
  shown,
} from '../../../utils/claude.ts';
import { KEY, takeKeys } from '../../../utils/pane.ts';
import { openPull } from '../../../utils/train.ts';

const BOOT_MS = 30_000;
const ROW = '#91 Draw markdown';
const LINES = ['one', 'two', 'three', 'four'];
const body = LINES.join('\n\n');

const comment = (id: number, last: string) => ({
  id,
  author: 'thekevinscott',
  body: last,
  createdAt: '2026-11-02T00:00:00Z',
});

// Each tab takes more rows than the list's three, and fewer than the third of the screen Claude Code gives a pane at most.
const inReview = {
  ...openIssue(91, 'Draw markdown', {
    body,
    comments: [comment(1, 'The last word on the issue')],
  }),
  'pull-requests/95.json': openPull(repo, 95, 'issue-91', 'a'.repeat(40), {
    body,
    fixes: [91],
    comments: [
      { ...comment(2, 'The last word on the pull request'), kind: 'comment' },
    ],
    files: [
      {
        path: 'src/draw.ts',
        additions: 9,
        deletions: 0,
        patch: `@@ -0,0 +1,9 @@\n${'+another line\n'.repeat(8)}+the last line`,
      },
    ],
  }),
};

/** The terminal is too narrow for a pane beside the chat, so the pane takes rows from it, as many as tf asks for. */
describe('An issue opened in a pane under the chat', () => {
  const claude = claudePerTest({
    columns: 100,
    rows: 60,
    world: storedWorld(inReview),
    started: async term => {
      await shown(term.getByText(/Claude Code v\d/), BOOT_MS);
      term.submit('/twilightfactory');
      await shown(term.getByText(ROW), BOOT_MS);
    },
  });
  beforeEach(async () => {
    const { term } = claude();
    await takeKeys(term, ROW);
    term.write(KEY.enter);
    await shown(term.getByText('Esc back'), BOOT_MS);
    await viewTakesInput();
  }, 60_000);

  /** At the list's height only the issue's title would show. */
  test('shows all of it, down to its last comment', async () => {
    await shown(claude().term.getByText('The last word on the issue'));
  });

  /** Each tab has its own height. */
  test('shows all of its pull request on 2', async () => {
    const { term } = claude();
    term.write('2');
    await shown(term.getByText('The last word on the pull request'));
  });

  /** A diff is the longest of the three. */
  test('shows all of a short diff on 3', async () => {
    const { term } = claude();
    term.write('3');
    await shown(term.getByText('+the last line'));
  });
});
