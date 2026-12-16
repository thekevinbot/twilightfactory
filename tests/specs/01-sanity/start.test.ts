/**
 * Opening tf in a repository draws its issues without first flashing a failure. The mod reads the pane from tf's loop,
 * which listens on its socket only once it has started; a read before then is the loop starting, not tf crashing (#3396).
 */
import type { Locator } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';
import { expect, vi } from 'vitest';
import { FULL_WIDTH } from '../../config.ts';
import { startClaude } from '../../utils/claude-code.ts';
import { idleGitHub } from '../../utils/github.ts';
import { checkout } from '../../utils/repo.ts';
import { mainRun, seedStore } from '../../utils/store.ts';

const repo = 'acme/widgets';

/** The pane shows issue #91 from the store, and never "tf crashed" on the way there. */
test('It draws the issues on start without showing tf crashed', async ({
  terminal,
}) => {
  const { cwd, sha } = await checkout(repo);
  const github = await idleGitHub(repo, sha);
  await seedStore(cwd, {
    'main.json': { branch: 'main', sha },
    'runs/1.json': mainRun(1, sha),
    [`statuses/${sha}.json`]: { sha, statuses: [] },
    'issues/91.json': {
      number: 91,
      title: 'Open and in review',
      body: '',
      state: 'open',
      labels: [],
      author: 'thekevinbot',
      url: `https://github.com/${repo}/issues/91`,
      createdAt: '2026-12-14T00:00:00Z',
    },
  });
  try {
    const term = await startClaude(terminal, FULL_WIDTH, {
      cwd,
      env: github.env,
    });
    const crashed: Locator = term.getByText('tf crashed');
    let seen = false;
    await vi.waitFor(
      () => {
        seen ||= crashed.isVisible();
        expect(term.getByText(/#91 /).isVisible()).toBe(true);
      },
      { timeout: 1000, interval: 10 },
    );
    expect(seen).toBe(false);
  } finally {
    await github.stop();
  }
});
