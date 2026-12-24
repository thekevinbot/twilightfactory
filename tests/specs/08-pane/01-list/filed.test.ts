/** An issue anyone files on GitHub reaches the list by itself, so the pane is all Kevin has to watch (#3396). */
import { beforeEach, describe, test } from 'vitest';
import { claudePool, repo, shown } from '../../../utils/claude-pool.ts';
import { fileOnGitHub } from '../../../utils/filed-issue.ts';

const ROW = '#91 Draw markdown';

/** The pane is open with no issues listed when #91 is filed, and tf has just asked GitHub for it. */
describe('An issue filed on GitHub while the pane is open', () => {
  const claude = claudePool({ tests: 1 });
  beforeEach(async () => {
    await fileOnGitHub(claude(), repo, 91, 'Draw markdown');
  }, 60_000);

  /** No key and no `tf` command asks for it. */
  test('It joins the list within a second of tf reading it', async () => {
    await shown(claude().term.getByText(ROW));
  });
});
