/**
 * `tf settings` and `tf set` read and write one checkout's settings, such as auto-pickup, kept in a gitignored
 * `.twilightfactory/state.json` (#959, #1084). The loop holds the one dirsql instance, so both ask it (#1474).
 */
import { execFileSync } from 'node:child_process';
import { describe, expect, test } from 'vitest';
import { runTf } from '../../utils/command.ts';
import { warmLoop } from '../../utils/warm-loop.ts';

const tf = warmLoop('acme/widgets');

const settings = async () => {
  const { cwd, env } = tf();
  return JSON.parse((await runTf(cwd, env, 'settings', '--json')).stdout);
};

/** A checkout nobody has set anything in. */
describe('With nothing set', () => {
  /** Off until Kevin turns it on, and listed so the popover can offer it (#1084). */
  test('auto-pickup is listed as off', async () => {
    expect(await settings()).toEqual({ 'auto-pickup': false });
  });
});

/** A checkout with a theme and auto-pickup saved. */
describe('With settings saved', () => {
  /**
   * A number read back as text would change what tf does with it. It is there as soon as `tf set` returns: on a busy box a
   * read right after it, as the settings popover makes, still found the old value (#3396).
   */
  test('tf set keeps the others, and each value keeps its type', async () => {
    const { cwd, env, seed } = tf();
    await seed({ 'state.json': { theme: 'light', 'auto-pickup': true } });
    expect((await runTf(cwd, env, 'set', 'width', '80')).code).toBe(0);
    expect(await settings()).toEqual({
      theme: 'light',
      'auto-pickup': true,
      width: 80,
    });
  });
});

/** A checkout whose origin is now the SSH address of the same repository. */
describe('An SSH origin', () => {
  /** Most checkouts are cloned over SSH, and a command must find the loop of the same repository either way (#1543). */
  test('names the same repository as its HTTPS address', async () => {
    const { cwd } = tf();
    execFileSync(
      'git',
      ['remote', 'set-url', 'origin', 'git@github.com:acme/widgets.git'],
      { cwd },
    );
    expect(await settings()).toEqual({ 'auto-pickup': false });
  });
});

/** A checkout whose origin is on GitLab. */
describe('An origin that is not GitHub', () => {
  /** tf would otherwise ask GitHub about a repository that isn't there (#1543). */
  test('fails and says so', async () => {
    const { cwd, env } = tf();
    execFileSync(
      'git',
      ['remote', 'set-url', 'origin', 'git@gitlab.com:acme/widgets.git'],
      { cwd },
    );
    const { code, stderr } = await runTf(cwd, env, 'settings', '--json');
    expect(stderr).toBe(
      'tf: origin is not a GitHub repository: git@gitlab.com:acme/widgets.git\n',
    );
    expect(code).toBe(1);
  });
});
