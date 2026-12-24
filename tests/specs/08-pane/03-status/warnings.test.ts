/** Warnings beside main's state on the status row: main is behind GitHub, or tf's config has a mistake (#594, #706). */
import { execFileSync } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { modWithCli } from '../../../utils/agent-world.ts';
import { claudePool, repo, shown } from '../../../utils/claude-pool.ts';
import { checkout } from '../../../utils/repo.ts';

// Room for a warning beside the buttons.
const WIDE = 260;

// origin/main is `ahead` commits past main, made `minutes` ago. Main tracks no branch, so tf can't pull it.
const behind = (ahead: number, minutes: number) => async () => {
  const made = await checkout(repo);
  const date = new Date(Date.now() - minutes * 60_000).toISOString();
  const git = (...args: string[]) =>
    execFileSync(
      'git',
      ['-c', 'user.name=tf', '-c', 'user.email=tf@example.com', ...args],
      {
        cwd: made.cwd,
        encoding: 'utf8',
        env: { ...process.env, GIT_COMMITTER_DATE: date },
      },
    ).trim();
  let head = made.sha;
  for (let i = 0; i < ahead; i += 1) {
    head = git('commit-tree', 'HEAD^{tree}', '-p', head, '-m', `merged ${i}`);
  }
  git('update-ref', 'refs/remotes/origin/main', head);
  return made;
};

/** GitHub's main gained 3 commits half an hour ago, and this checkout still lacks them. */
describe('Main has been behind for a while', () => {
  const claude = claudePool({
    tests: 1,
    columns: WIDE,
    world: behind(3, 30),
  });

  /** tf pulls within minutes of a merge, so this means its pulls fail, and Kevin would be running old code (#706). */
  test('The row says by how many commits', async () => {
    await shown(
      claude().term.getByText(
        'passing · ⚠ main is 3 commits behind origin/main',
      ),
    );
  });
});

/** GitHub's main gained a commit just now. */
describe('Main fell behind just now', () => {
  const claude = claudePool({ tests: 1, columns: WIDE, world: behind(1, 0) });

  /** It is normal until tf has had time to pull, so the row stays quiet (#706). */
  test('The row says nothing of it', () => {
    const { term } = claude();
    expect(term.getByText(/passing +review/).cells).not.toEqual([]);
    expect(term.getByText('behind origin/main').cells).toEqual([]);
  });
});

const configured =
  (toml: string, file = '.twilightfactory.toml') =>
  async () => {
    const made = await checkout(repo);
    await writeFile(path.join(made.cwd, file), toml);
    return made;
  };

/** `.twilightfactory.toml` sets `colour`, which tf doesn't know. */
describe('A key tf does not know in its config', () => {
  const claude = claudePool({
    tests: 1,
    columns: WIDE,
    world: configured('colour = "blue"\n'),
  });

  /** tf runs on without the key, so without a warning a typo would silently do nothing (#594). */
  test('The row names the file and the key', async () => {
    await shown(
      claude().term.getByText(
        'passing · ⚠ .twilightfactory.toml: unknown key colour',
      ),
    );
  });
});

/** This machine's own config sets `poll_ms`, from when tf polled GitHub in several places. Now one sync reads it (#1474). */
describe('A retired key in the local config', () => {
  const claude = claudePool({
    tests: 1,
    columns: WIDE,
    world: configured('poll_ms = 50\n', '.twilightfactory.local.toml'),
  });

  /** The key changes nothing, so the row says so and names which of the two files to edit (#1904). */
  test('The row names the local file and the key', async () => {
    // The row has no room for the key's whole name.
    await shown(
      claude().term.getByText(
        'passing · ⚠ .twilightfactory.local.toml: unknown key p',
      ),
    );
  });
});

/** The second line of `.twilightfactory.toml` is not TOML. */
describe('A config tf cannot read', () => {
  const claude = claudePool({
    tests: 1,
    columns: WIDE,
    world: configured('# settings\nthis is not toml\n'),
  });

  /** tf starts no test run until it is fixed, so the row says where to look (#594). */
  test('The row names the file and what is wrong', async () => {
    await shown(
      claude().term.getByText(
        /passing · ⚠ \.twilightfactory\.toml: not valid TOML/,
      ),
    );
  });
});

/** A loop whose clock says its newest state was built ten minutes ago, as when it is stuck. */
describe('A loop that is stuck', () => {
  const claude = claudePool({
    tests: 1,
    columns: WIDE,
    plugin: modWithCli(
      "if (process.argv[2] === 'run') { const now = Date.now; Date.now = () => now() + 600_000; }",
    ),
  });

  /** Main's state is minutes old and would look current without its age (#1238). */
  test("The row says how old tf's state is", async () => {
    await shown(claude().term.getByText('passing · ⚠ stale: 10m old'));
  });
});
