import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buildFixture } from '../../../utils/fixture.ts';
import { gitRepo } from '../../../utils/repos.ts';

const OLD_SPEC = `import { expect, test } from 'vitest';

test('It keeps the old behaviour', () => {
  expect(1).toBe(1);
});
`;

const NEW_CASE = `
test('It adds a new case', () => {
  const total = 2 + 2;
  expect(total).toBe(4);
});
`;

const NEW_SPEC = `import { describe, expect, it } from 'vitest';

describe('Parsing', () => {
  it('reads a number', () => {
    expect(Number('7')).toBe(7);
  });
});
`;

// Commit `reviewed` holds the old spec; `head` adds tests and src on top.
export const repo = (extra: Record<string, string> = {}) => buildFixture('review-repos', () => build(extra));

const build = (extra: Record<string, string>) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'tf-review-'));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim();
  const write = (file: string, text: string) => {
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    writeFileSync(path.join(dir, file), text);
  };
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'tf');
  git('config', 'user.email', 'tf@example.com');
  write('tests/specs/old.test.ts', OLD_SPEC);
  git('add', '.');
  git('commit', '-q', '-m', 'old spec');
  const reviewed = git('rev-parse', 'HEAD');
  write('tests/specs/old.test.ts', OLD_SPEC + NEW_CASE);
  write('tests/specs/new.test.ts', NEW_SPEC);
  for (const [file, text] of Object.entries(extra)) {
    write(file, text);
  }
  write('src/add.ts', 'export const add = (a: number, b: number) =>\n  a + b;\n');
  git('add', '.');
  git('commit', '-q', '-m', 'new tests');
  const head = git('rev-parse', 'HEAD');
  git('remote', 'add', 'origin', 'https://github.com/thekevinscott/twilightfactory.git');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  return { dir, reviewed, head };
};

// A checkout from gitRepo() whose origin pushes to a bare repo of the test's own, as Mark reviewed needs. `setup` runs
// on the checkout before its origin is made.
export const pushingCheckout = async (setup: (cwd: string) => void) => {
  const dir = await buildFixture('pushing-checkout', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'tf-review-origin-'));
    const cwd = path.join(root, 'checkout');
    const bare = path.join(root, 'origin.git');
    cpSync(await gitRepo(), cwd, { recursive: true });
    setup(cwd);
    execFileSync('git', ['init', '-q', '--bare', bare]);
    execFileSync('git', ['config', 'remote.origin.pushurl', bare], { cwd });
    return root;
  });
  return { cwd: path.join(dir, 'checkout'), bare: path.join(dir, 'origin.git') };
};
