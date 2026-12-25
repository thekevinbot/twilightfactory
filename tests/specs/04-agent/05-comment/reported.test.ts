/**
 * A scheduled agent writes its findings to .state/issues/, and tf files them, since agents never call GitHub (#1120). Each
 * spec runs `tf run` on a repo whose agent finished a run with reports, with the open issues in the sync's store (#3396),
 * and reads the issues tf files on GitHub.
 */
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { given } from '../../../utils/given.ts';
import { agentsOnMain } from '../../../utils/scheduled.ts';
import { storedIssue } from '../../../utils/store.ts';
import { startTrain, trainStore, warmTrain } from '../../../utils/train.ts';
import { git, trainCheckout } from '../../../utils/train-git.ts';
import { until } from '../../../utils/until.ts';
import { agentState } from '../../../utils/worktrees.ts';

const repo = 'acme/widgets';
const STATE_FILE = '.state/scheduled/agent.json';
// Fires once a year, so a spec knows the fire a run answers.
const YEARLY = '0 0 1 1 *';
const YEAR = new Date().getUTCFullYear();
const DUE = `${YEAR}-01-01T00:00:00.000Z`;
warmTrain(repo, { onMain: agentsOnMain({ qa: { cron: YEARLY } }) });
const RUN = `the scheduled agent \`qa\`, on its run due ${DUE}`;

const worktree = (cwd: string) => path.join(cwd, '.worktrees', 'agent-qa');

const stateOf = (cwd: string) => {
  const file = path.join(worktree(cwd), STATE_FILE);
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : undefined;
};

// qa on origin/main, having finished this year's run with these files in its worktree.
const reported = (files: Record<string, string>) =>
  given(async () => {
    const checkout = await trainCheckout(repo, []);
    const { cwd } = checkout;
    const dir = worktree(cwd);
    git(
      cwd,
      'worktree',
      'add',
      '-q',
      '--no-track',
      dir,
      '-b',
      'agent-qa',
      'origin/main',
    );
    agentState(dir, 'scheduled/agent.json', {
      state: 'complete',
      tries: 1,
      due: DUE,
    });
    mkdirSync(path.join(dir, '.state', 'issues'), { recursive: true });
    for (const [name, text] of Object.entries(files)) {
      writeFileSync(path.join(dir, name), text);
    }
    const start = (more: Record<string, object> = {}) =>
      startTrain(checkout, { ...trainStore(checkout, []), ...more });
    return { checkout, dir, start };
  });

const openIssue = {
  'issues/3.json': storedIssue(repo, 3, { title: 'Help text is stale' }),
};

type Loop = Awaited<ReturnType<typeof startTrain>>;

const filed = async (loop: Loop) =>
  (await loop.github.requests())
    .filter(
      ({ method, absoluteUrl }) =>
        method === 'POST' &&
        new URL(absoluteUrl).pathname.endsWith(`/repos/${repo}/issues`),
    )
    .map(({ body }) => JSON.parse(body));

/**
 * Each markdown file becomes one issue: the first line is the title, the rest the body. The run link lets Kevin trace an
 * issue to the run that found it. A scheduled run has no issue or pull request to comment on.
 */
describe("A scheduled agent's reported issues", () => {
  const ready = reported({
    '.state/issues/slow-start.md':
      '# Start takes ten seconds\n\n`tf` waits on the network before it draws.\n',
    '.state/issues/typo.md': 'A typo in the README\n\nIt says "teh".\n',
    'comment.md': 'Nothing to say.\n',
  });

  /** The two reports are filed as they are, and the comment.md beside them goes nowhere. */
  test('are filed with its label and a link back to the run, and no comment is posted', async () => {
    const { checkout, start } = ready();
    const loop = await start();
    await until(
      async () =>
        (await filed(loop)).length === 2 &&
        stateOf(checkout.cwd)?.finished === true,
    );
    expect(await filed(loop)).toEqual([
      {
        title: 'Start takes ten seconds',
        body: `\`tf\` waits on the network before it draws.\n\nReported by ${RUN}`,
        labels: ['qa'],
      },
      {
        title: 'A typo in the README',
        body: `It says "teh".\n\nReported by ${RUN}`,
        labels: ['qa'],
      },
    ]);
    expect(stateOf(checkout.cwd)?.finished).toBe(true);
    expect(
      (await loop.github.writes()).filter(write => /\/comments$/.test(write)),
    ).toEqual([]);
  });
});

/** A scheduled agent can find the same problem every run. Issue #3, "Help text is stale", is open. */
describe('A report of a problem that has an open issue', () => {
  const ready = reported({
    '.state/issues/stale.md': '# Help text is stale\n\nAgain.\n',
    '.state/issues/new.md': '# Something new\n\nBody.\n',
  });

  /** Only its title is compared. Both files go, so a restarted step or the next tick can't file the new one again. */
  test('is skipped, the other is filed once, and both reports are removed', async () => {
    const { checkout, dir, start } = ready();
    const loop = await start(openIssue);
    await until(() => stateOf(checkout.cwd)?.finished === true);
    expect(await filed(loop)).toEqual([
      {
        title: 'Something new',
        body: `Body.\n\nReported by ${RUN}`,
        labels: ['qa'],
      },
    ]);
    expect(readdirSync(path.join(dir, '.state/issues'))).toEqual([]);
  });
});
