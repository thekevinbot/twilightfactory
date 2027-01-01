/**
 * The pre-push hook refuses unsigned commits before they reach GitHub, whose ruleset would reject them and block their
 * pull request (#1270). A branch can't loosen the check for its own push. Each test pushes from a throwaway clone with
 * this repository's hooks to a bare origin on disk.
 */
import { rmSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, test } from 'vitest';
import { hookedClone } from '../../utils/hooked-clone.ts';

const LOOSE = 'pre-push:\n  commands:\n    ok:\n      run: "true"\n';

/** A push from a branch made on main, which origin has. */
describe('A push', () => {
  let clone: ReturnType<typeof hookedClone>;
  beforeEach(() => {
    clone = hookedClone();
    clone.git('checkout', '-q', '-b', 'issue');
  }, 60_000);

  const unsigned = () => {
    clone.git('commit', '-q', '--no-verify', '--allow-empty', '-m', 'unsigned');
    return clone.git('rev-parse', 'HEAD');
  };

  /** The refusal names the commit, so its author can sign it. */
  test('is refused when it carries an unsigned commit', () => {
    const sha = unsigned();
    const { status, output } = clone.tryGit('push', 'origin', 'issue');
    expect(status).not.toBe(0);
    expect(output).toContain('this repo requires signed commits');
    expect(output).toContain(sha);
  });

  /** Commits origin has were checked when they were first pushed. */
  test('passes when origin has all its commits', () => {
    expect(clone.tryGit('push', 'origin', 'issue').status).toBe(0);
  });

  /** A delete pushes no commit. */
  test('passes when it deletes a branch', () => {
    clone.git('push', '-q', '--no-verify', 'origin', 'issue');
    expect(clone.tryGit('push', 'origin', '--delete', 'issue').status).toBe(0);
  });

  /** The hook runs main's copy of the check, so editing it on a branch changes nothing (#1272). */
  test('is refused though its branch edits the check to pass everything', () => {
    clone.write('.lefthook/signed-commits.sh', 'exit 0\n');
    clone.git('commit', '-q', '--no-verify', '-am', 'loosen the check');
    const { status, output } = clone.tryGit('push', 'origin', 'issue');
    expect(status).not.toBe(0);
    expect(output).toContain('this repo requires signed commits');
  });

  /** A branch that drops the pre-push entry from its lefthook.yml, and empties the check, still gets main's check (#1288). */
  test('is refused though its branch drops the check from lefthook.yml', () => {
    clone.write('lefthook.yml', LOOSE);
    clone.write('.lefthook/signed-commits.sh', 'exit 0\n');
    clone.git('commit', '-q', '--no-verify', '-am', 'drop the check');
    const { status, output } = clone.tryGit('push', 'origin', 'issue');
    expect(status).not.toBe(0);
    expect(output).toContain('this repo requires signed commits');
  });

  /** lefthook puts its hooks in place again on any run after lefthook.yml changed. */
  describe('After lefthook synced its hooks from such a branch', () => {
    beforeEach(() => {
      clone.write('lefthook.yml', `pre-commit:\n  commands: {}\n${LOOSE}`);
      // lefthook compares times to the second, so a file from this same second looks unchanged.
      const later = new Date(Date.now() + 5000);
      utimesSync(path.join(clone.cwd, 'lefthook.yml'), later, later);
      clone.git('commit', '-q', '-am', 'drop the check');
    }, 60_000);

    /** The sync must not replace the installed check with the branch's own hook (#1306). */
    test('is still refused', () => {
      const { status, output } = clone.tryGit('push', 'origin', 'issue');
      expect(status).not.toBe(0);
      expect(output).toContain('this repo requires signed commits');
    });
  });
});

/** Installing over what an earlier `lefthook install` left behind. */
describe('An install', () => {
  let clone: ReturnType<typeof hookedClone>;
  beforeEach(() => {
    clone = hookedClone();
    const hooks = clone.git('config', 'core.hooksPath');
    rmSync(path.join(hooks, 'pre-commit'));
    writeFileSync(path.join(hooks, 'pre-commit'), '#!/bin/sh\nexit 0\n');
    clone.install();
    clone.write('a.ts', 'export const   a = 1\n');
    clone.git('add', 'a.ts');
    clone.git('commit', '-q', '-m', 'a');
  }, 60_000);

  /** A stray pre-commit file made the next install fail, so commits went in unformatted (#2309). */
  test('replaces a stray pre-commit file, and commits are formatted again', () => {
    expect(clone.git('show', 'HEAD:a.ts')).toBe('export const a = 1;');
  });
});
