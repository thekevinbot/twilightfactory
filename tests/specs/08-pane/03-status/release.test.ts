/** The status row's release button: it says when a release is due and cuts one at main's head once Kevin confirms (#571). */
import { beforeEach, describe, expect, test } from 'vitest';
import { storedWorld } from '../../../utils/agent-world.ts';
import {
  claudePool,
  openIssue,
  rung,
  shown,
} from '../../../utils/claude-pool.ts';
import { KEY, takeKeys } from '../../../utils/pane.ts';

const DUE = /release due/;

/** Main's head passed its tests and is 3 commits past the newest release. The ring starts on the release button. */
describe('The release button', () => {
  const claude = claudePool({
    tests: 1,
    world: storedWorld(openIssue(91, 'Newest issue')),
    gitHub: {
      released: {
        tag: 'v2026.11.01-aaaaaaa',
        commits: 3,
        files: ['src/index.ts'],
      },
    },
  });
  beforeEach(async () => {
    const { term } = claude();
    await shown(term.getByText('#91 Newest issue'), 30_000);
    await shown(term.getByText(DUE), 5000);
    await takeKeys(term, '#91 Newest issue');
    term.write(KEY.up);
    await rung(term.getByText('passing'));
    term.write(KEY.right);
    await rung(term.getByText(/review(?= +release)/));
    term.write(KEY.right);
    await rung(term.getByText(DUE));
  }, 60_000);

  /** Main only moves on a passing train, so its head is the release (#1810). A release can't be taken back, so nothing is posted before the answer. */
  test("Enter asks first, naming the commit and what's new, and confirming cuts the release at main's head", async () => {
    const { github, sha, term } = claude();
    const short = sha.slice(0, 7);
    const releases = async () =>
      (await github.requests()).filter(
        ({ method, absoluteUrl }) =>
          method === 'POST' && absoluteUrl.endsWith('/releases'),
      );
    term.write(KEY.enter);
    await shown(term.getByText('3 commits since v2026.11.01-aaaaaaa'));
    await shown(
      term.getByText(
        new RegExp(`Release ${short} as v\\d{4}\\.\\d{2}\\.\\d{2}-${short}\\?`),
      ),
    );
    await shown(term.getByText('❯ 1. Release'));
    expect(await releases()).toEqual([]);
    // The dialog drops an Enter that comes too soon after it draws, which shows on no screen (#3465).
    await expect
      .poll(
        async () => {
          if (term.getByText('❯ 1. Release').cells.length > 0) {
            term.write(KEY.enter);
          }
          return (await releases()).map(({ body }) => {
            const { tag_name: tag, target_commitish: at } = JSON.parse(body);
            return { at, tagged: tag.endsWith(`-${short}`) };
          });
        },
        { interval: 50 },
      )
      .toEqual([{ at: sha, tagged: true }]);
  });
});
