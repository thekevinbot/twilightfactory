/** The status row's release button: it says when a release is due and cuts one at main's head once Kevin confirms (#571). */
import type { Terminal } from 'curtaincall-cli';
import { beforeEach, describe, expect, test } from 'vitest';
import { storedWorld } from '../../../utils/agent-world.ts';
import {
  claudePerTest,
  gone,
  openIssue,
  rung,
  shown,
} from '../../../utils/claude.ts';
import {
  questionTakesAnswer,
  viewTakesInput,
} from '../../../utils/claude-deaf.ts';
import { KEY, click, takeKeys } from '../../../utils/pane.ts';
import { mainRun } from '../../../utils/store.ts';

const DUE = /release due/;
const TAG = 'v2026.11.01-aaaaaaa';
// Main is 3 commits of code past the newest release.
const released = { tag: TAG, commits: 3, files: ['src/index.ts'] };

/** Main's head passed its tests and is 3 commits past the newest release. Enter on the release button has opened its question. */
describe('The release button', () => {
  const claude = claudePerTest({
    world: storedWorld(openIssue(91, 'Newest issue')),
    gitHub: { released },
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
    term.write(KEY.enter);
    // Claude Code holds a dialog back for over a second after a key.
    await shown(term.getByText('❯ 1. Release'), 10_000);
  }, 60_000);

  /** Kevin can look at what a release would hold and back out (#571). */
  test('Escape on its question cuts nothing', async () => {
    const { github, term } = claude();
    term.write(KEY.escape);
    await gone(term, '❯ 1. Release');
    await shown(term.getByText(DUE));
    // Nothing on the screen follows an Escape. Once a claim made after it reaches GitHub, a wrong release has too.
    await takeKeys(term, '#91 Newest issue');
    term.write('a');
    await expect
      .poll(async () => (await github.writes()).join(), { interval: 10 })
      .toContain('/issues/91/labels');
    expect((await github.writes()).join()).not.toContain('/releases');
  });

  /** Main only moves on a passing train, so its head is the release (#1810). A release can't be taken back, so nothing is posted before the answer. */
  test("It asks first, naming the commit and what's new, and confirming cuts the release at main's head", async () => {
    const { github, sha, term } = claude();
    const short = sha.slice(0, 7);
    const releases = async () =>
      (await github.requests()).filter(
        ({ method, absoluteUrl }) =>
          method === 'POST' && absoluteUrl.endsWith('/releases'),
      );
    await shown(term.getByText(`3 commits since ${TAG}`));
    await shown(
      term.getByText(
        new RegExp(`Release ${short} as v\\d{4}\\.\\d{2}\\.\\d{2}-${short}\\?`),
      ),
    );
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

  /** GitHub takes no release, as with a token that may not cut one. */
  describe('when GitHub refuses it', () => {
    beforeEach(async () => {
      await claude().github.refuseRelease();
      await questionTakesAnswer();
    }, 60_000);

    /** Kevin confirmed one, so without a word he would take it as cut (#571). */
    test("confirming says it couldn't be released, and the button still offers it", async () => {
      const { sha, term } = claude();
      term.write(KEY.enter);
      // A toast wraps.
      await shown(term.getByText("tf: couldn't release"));
      await shown(term.getByText(`-${sha.slice(0, 7)}: crashed`));
      await shown(term.getByText(DUE));
    });
  });
});

/** The same button under the mouse: the hook clicks it and waits for its question. */
describe('A click on the release button', () => {
  const claude = claudePerTest({
    gitHub: { released },
    started: term => shown(term.getByText(DUE), 30_000),
  });
  beforeEach(async () => {
    const { term } = claude();
    await viewTakesInput();
    click(term, DUE);
    await shown(term.getByText('❯ 1. Release'), 10_000);
  }, 60_000);

  /** Kevin may reach for the mouse, and a release can't be taken back (#571). */
  test('asks as Enter does, with nothing cut yet', async () => {
    const { github, term } = claude();
    await shown(term.getByText(`3 commits since ${TAG}`));
    expect((await github.writes()).join()).not.toContain('/releases');
  });
});

/** The button says a release is due, as main is 3 commits of code past the newest one, until something changes. */
describe('A release that is due', () => {
  const claude = claudePerTest({
    gitHub: { released },
    started: term => shown(term.getByText(DUE), 30_000),
  });
  const quiet = async (term: Terminal) => {
    await gone(term, DUE);
    await shown(term.getByText(/review +release/));
  };

  /** Tests, docs and workflows reach nobody who runs tf, so they call for no release (#571). */
  test('goes quiet when main has gained only tests, docs and workflows', async () => {
    const { seed, sha, term } = claude();
    await seed({
      'release-since.json': {
        tag: TAG,
        sha,
        commits: 4,
        files: [
          'tests/a.test.ts',
          'docs/b.png',
          '.github/workflows/c.yml',
          'README.md',
        ],
      },
    });
    await quiet(term);
  });

  /** Without trains main can move untested, so a release waits for its newest run to pass (#571). */
  test("goes quiet when main's newest run fails", async () => {
    const { seed, sha, term } = claude();
    await seed({ 'runs/2.json': mainRun(2, sha, { conclusion: 'failure' }) });
    await quiet(term);
  });
});
