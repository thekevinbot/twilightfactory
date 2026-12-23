/**
 * A scheduled agent writes its findings to .state/issues/, and tf files them, since agents never call GitHub (#1120). Each
 * spec runs `tf run` on a repo whose agent finished a run with reports, with the open issues in the sync's store (#3396),
 * and reads the issues tf files on GitHub.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { startTrain, trainStore, warmTrain } from '../../../utils/train.ts';
import { git, trainCheckout } from '../../../utils/train-git.ts';

const repo = 'acme/widgets';
warmTrain(repo);
const STATE_FILE = '.state/scheduled/agent.json';
// Fires once a year, so a spec knows the fire a run answers.
const YEARLY = '0 0 1 1 *';
const YEAR = new Date().getUTCFullYear();
const DUE = `${YEAR}-01-01T00:00:00.000Z`;
const RUN = `the scheduled agent \`qa\`, on its run due ${DUE}`;

const waitFor = async (done: () => boolean | Promise<boolean>, ms = 800) => {
  const deadline = Date.now() + ms;
  while (!(await done()) && Date.now() < deadline) {
    await new Promise(resolve => {
      setTimeout(resolve, 25);
    });
  }
};

const worktree = (cwd: string) => path.join(cwd, '.worktrees', 'agent-qa');

const stateOf = (cwd: string) => {
  const file = path.join(worktree(cwd), STATE_FILE);
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : undefined;
};

// qa on origin/main, having finished this year's run with these files in .state/issues/.
const reported = async (files: Record<string, string>) => {
  const checkout = await trainCheckout(repo, []);
  const { cwd } = checkout;
  mkdirSync(path.join(cwd, 'agents', 'qa'), { recursive: true });
  writeFileSync(
    path.join(cwd, 'agents', 'qa', 'agent.json'),
    JSON.stringify({ name: 'qa', label: 'qa', cron: YEARLY }),
  );
  writeFileSync(path.join(cwd, 'agents', 'qa', 'system.md'), 'The qa agent.\n');
  git(cwd, 'add', '-A');
  git(cwd, 'commit', '-q', '-m', 'agents');
  git(cwd, 'push', '-q', 'origin', 'HEAD:main');
  git(cwd, 'fetch', '-q', 'origin');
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
  mkdirSync(path.join(dir, '.state', 'scheduled'), { recursive: true });
  mkdirSync(path.join(dir, '.state', 'issues'), { recursive: true });
  writeFileSync(path.join(dir, '.state', '.gitignore'), '*\n');
  writeFileSync(
    path.join(dir, STATE_FILE),
    JSON.stringify({ state: 'complete', tries: 1, due: DUE }),
  );
  for (const [name, text] of Object.entries(files)) {
    writeFileSync(path.join(dir, '.state', 'issues', name), text);
  }
  return {
    checkout: { ...checkout, main: git(cwd, 'rev-parse', 'HEAD') },
    dir,
  };
};

// Issue #3, open, in the store.
const openIssue = {
  'issues/3.json': {
    number: 3,
    title: 'Help text is stale',
    body: '',
    state: 'open',
    labels: [],
    author: 'thekevinbot',
    url: `https://github.com/${repo}/issues/3`,
    createdAt: '2026-12-14T00:00:00Z',
  },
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

/** The qa agent finished this year's run and left reports behind. */
describe("A scheduled agent's reported issues", () => {
  /**
   * Each markdown file becomes one issue: the first line is the title, the rest the body. The run link lets Kevin trace an
   * issue to the run that found it. A scheduled run has no issue or pull request to comment on, so its comment.md is never
   * posted.
   */
  test('It files each issue an agent reports, with its label and a link back to the run, and posts no comment', async () => {
    const { checkout, dir } = await reported({
      'slow-start.md':
        '# Start takes ten seconds\n\n`tf` waits on the network before it draws.\n',
      'typo.md': 'A typo in the README\n\nIt says "teh".\n',
    });
    writeFileSync(path.join(dir, 'comment.md'), 'Nothing to say.\n');
    const loop = await startTrain(checkout, trainStore(checkout, []));
    await waitFor(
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

  /** A scheduled agent can find the same problem every run. Matching on title keeps it from filing a duplicate of an open issue. */
  test('It skips a reported issue whose title matches an open issue', async () => {
    const { checkout } = await reported({
      'stale.md': '# Help text is stale\n\nAgain.\n',
      'new.md': '# Something new\n\nBody.\n',
    });
    const loop = await startTrain(checkout, {
      ...trainStore(checkout, []),
      ...openIssue,
    });
    await waitFor(() => stateOf(checkout.cwd)?.finished === true);
    expect(await filed(loop)).toEqual([
      {
        title: 'Something new',
        body: `Body.\n\nReported by ${RUN}`,
        labels: ['qa'],
      },
    ]);
  });

  /** Reports are deleted after filing, so a restarted step or the next tick can't file them again. */
  test('It removes each report once it is filed or skipped, so the next run files nothing twice', async () => {
    const { checkout, dir } = await reported({
      'stale.md': '# Help text is stale\n',
      'new.md': '# Something new\n\nBody.\n',
    });
    const loop = await startTrain(checkout, {
      ...trainStore(checkout, []),
      ...openIssue,
    });
    await waitFor(() => stateOf(checkout.cwd)?.finished === true);
    expect(existsSync(path.join(dir, '.state/issues/stale.md'))).toBe(false);
    expect(existsSync(path.join(dir, '.state/issues/new.md'))).toBe(false);
    expect(await filed(loop)).toHaveLength(1);
  });
});
