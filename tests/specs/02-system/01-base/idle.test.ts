/** An idle repository: main's head passed its tests, so tf shows main passing and writes nothing to GitHub (#3396). */
import { expect as expectTerminal } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';
import { beforeAll, expect } from 'vitest';
import { FULL_WIDTH } from '../../../config.ts';
import { startClaude } from '../../../utils/claude-code.ts';
import { idleGitHub } from '../../../utils/github.ts';
import { checkout } from '../../../utils/repo.ts';
import { mainRun, seedStore } from '../../../utils/store.ts';

const repo = 'acme/widgets';
let cwd: string;
let github: Awaited<ReturnType<typeof idleGitHub>>;
beforeAll(async () => {
  const idle = await checkout(repo);
  ({ cwd } = idle);
  github = await idleGitHub(repo, idle.sha);
  await seedStore(cwd, {
    'main.json': { branch: 'main', sha: idle.sha },
    'runs/1.json': mainRun(1, idle.sha),
    [`statuses/${idle.sha}.json`]: { sha: idle.sha, statuses: [] },
  });
  return github.stop;
});

/** The mod starts tf's loop, reads main's passing run from the store, and draws it with no dot beside it (#991). */
test('The pane shows main passing on an idle repository with no dot, and tf writes nothing to GitHub', async ({
  terminal,
}) => {
  const term = await startClaude(terminal, FULL_WIDTH, {
    cwd,
    env: github.env,
  });
  await expectTerminal(term.getByText(/🟢\s+passing/)).toBeVisible();
  await expectTerminal(term.getByText('tests running')).notToBeVisible();
  const [state] = term.getByText('🟢').cells;
  expect(
    term.getByText(/[◯●]/).cells.filter(cell => cell.row === state?.row),
  ).toEqual([]);
  expect(await github.writes()).toEqual([]);
});
