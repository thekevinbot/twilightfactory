/** tf removes a merged issue's worktree, even one a Claude Code session was opened in (#903). */
import { existsSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import {
  bootClaude,
  openIssue,
  repo,
  shown,
} from '../../../utils/claude-pool.ts';
import { until } from '../../../utils/delivery.ts';
import { checkout } from '../../../utils/repo.ts';
import { mainRun, seedStore } from '../../../utils/store.ts';
import { tfBuild } from '../../../utils/tf-build.ts';
import { git } from '../../../utils/train-git.ts';

/** The session's worktree is removed, and tf is then rebuilt, so the mod has to start its loop again. */
describe('A session whose worktree is gone', () => {
  let claude: Awaited<ReturnType<typeof bootClaude>>;
  beforeAll(async () => {
    const build = tfBuild();
    const main = await checkout(repo);
    const worktree = path.join(main.cwd, '.worktrees/side');
    git(main.cwd, 'worktree', 'add', '-q', worktree, '-b', 'side');
    await seedStore(main.cwd, {
      'main.json': { branch: 'main', sha: main.sha },
      'runs/1.json': mainRun(1, main.sha),
      ...openIssue(91, 'Newest issue'),
    });
    claude = await bootClaude({
      tests: 1,
      plugin: build.mod,
      world: async () => ({ cwd: worktree, sha: main.sha }),
    });
    await shown(claude.term.getByText('#91 Newest issue'));
    git(main.cwd, 'worktree', 'remove', '--force', worktree);
    const again = build.file('again');
    build.rebuild(
      `if (process.argv[2] === 'run') { (await import('node:fs')).writeFileSync(${JSON.stringify(again)}, ''); }`,
    );
    await until(() => existsSync(again), 15_000);
    await seedStore(main.cwd, openIssue(92, 'Filed since'));
    await shown(claude.term.getByText('#92 Filed since')).catch(
      () => undefined,
    );
  }, 60_000);
  afterAll(() => claude?.purge(), 60_000);

  /** A command can't start in a folder that is gone, so the loop starts from the main checkout and goes on reading it (#903). */
  test('still has tf running, and the pane follows it', () => {
    const { term } = claude;
    expect(term.getByText('#92 Filed since').isVisible()).toBe(true);
    expect(term.getByText('ERROR').isVisible()).toBe(false);
  });
});
