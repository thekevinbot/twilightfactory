/**
 * The pre-commit hook formats and lints each commit, as CI runs no lint (#1831). Each hook commits in a throwaway clone
 * with this repository's hooks, and the tests read the commit.
 */
import { beforeEach, describe, expect, test } from 'vitest';
import { hookedClone } from '../../utils/hooked-clone.ts';

const BROKEN = 'export const broken = () => {\n  debugger;\n};\n';

/** One commit of files that nothing has formatted. */
describe('A commit', () => {
  let clone: ReturnType<typeof hookedClone>;
  beforeEach(() => {
    clone = hookedClone();
    clone.write('probe.ts', 'export const   probe = (  a:number )=>a+1\n');
    clone.write('probe.css', '@layer probe{a{color:red}}\n');
    clone.git('add', '.');
    clone.git('commit', '-q', '-m', 'probe');
  }, 60_000);

  /** One fixed format, so two branches' edits to a file differ only where their code does (#1831, #1949). */
  test('holds its TypeScript and CSS formatted, with nothing left to commit', () => {
    expect(clone.git('show', 'HEAD:probe.ts')).toBe(
      'export const probe = (a: number) => a + 1;',
    );
    expect(clone.git('show', 'HEAD:probe.css')).toBe(
      '@layer probe {\n  a {\n    color: red;\n  }\n}',
    );
    expect(clone.git('status', '--porcelain')).toBe('');
  });
});

/** A merge of main, which holds a file that breaks a rule, as trains land without the hook (#1979). */
describe('A merge commit', () => {
  let clone: ReturnType<typeof hookedClone>;
  let own: ReturnType<ReturnType<typeof hookedClone>['tryGit']>;
  let merge: typeof own;
  beforeEach(() => {
    clone = hookedClone();
    const { git, tryGit, write } = clone;
    git('checkout', '-q', '-b', 'issue');
    write('own.ts', 'export const own = 1;\n');
    git('add', '.');
    git('commit', '-q', '--no-verify', '-m', 'own');
    git('checkout', '-q', 'main');
    write('from-main.ts', BROKEN);
    git('add', '.');
    git('commit', '-q', '--no-verify', '-m', 'main breaks a rule');
    git('checkout', '-q', 'issue');
    git('merge', '-q', '--no-commit', '--no-ff', 'main');
    write('own.ts', BROKEN);
    git('add', '.');
    own = tryGit('commit', '-m', 'merge');
    write('own.ts', 'export const own = 2;\n');
    git('add', '.');
    merge = tryGit('commit', '-m', 'merge');
  }, 60_000);

  /** The branch answers for its own files only, so what main brought in doesn't stop the merge (#1979). */
  test('is linted only in the files its branch changes', () => {
    expect(own.status).not.toBe(0);
    expect(own.output).toContain('own.ts');
    expect(own.output).not.toContain('from-main.ts');
    expect(merge.output).not.toContain('from-main.ts');
    expect(merge.status).toBe(0);
  });
});
