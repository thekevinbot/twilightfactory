/** Claude Code loads tf's mod and places its pane for the terminal's width. If this fails, Kevin has no pane to see tf in. */
import { expect } from 'vitest';
import { FULL_WIDTH } from '../../config.ts';
import { startClaude } from '../../utils/claude-code.ts';
import { readFileSync } from 'node:fs';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import type { TerminalFactory } from 'curtaincall-cli/vitest';
import { startClaude as startClaude_1 } from '../../utils-scheduled-to-be-deleted/claude-code.ts';
import { wiremockEnv } from '../../utils-scheduled-to-be-deleted/wiremock.ts';
import { wiremockRequests } from '../../utils-scheduled-to-be-deleted/wiremock.ts';
import { requestLog } from '../../utils-scheduled-to-be-deleted/wiremock.ts';
import { gitRepo } from '../../utils-scheduled-to-be-deleted/repos.ts';
import { spawnSync } from 'node:child_process';
import { chmodSync } from 'node:fs';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { cli } from '../../utils-scheduled-to-be-deleted/tf.ts';
import { startClaude as startClaude_3 } from '../../utils-scheduled-to-be-deleted/claude-code.ts';
import { describe } from 'vitest';
import { test } from 'curtaincall-cli/vitest';

/** On a wide terminal Claude Code docks tf's pane on the right by itself. */
test('It docks the pane on the right in a wide terminal', async ({
  terminal,
}) => {
  const term = await startClaude(terminal, FULL_WIDTH);
  const mod = await term.findMod();
  expect(mod.position.dock).toBe('right');
});

/** On a thin terminal the pane opens only when asked, here with Up from an empty prompt, and docks along the bottom. */
test('It docks the pane along the bottom in a thin terminal', async ({
  terminal,
}) => {
  const term = await startClaude(terminal, 100);
  // Up does nothing until the mod has loaded, so it is pressed again until the pane shows.
  const mod = await term.findMod({ onMiss: () => term.write('\x1b[A') });
  expect(mod.position.dock).toBe('bottom');
});

/**
 * The core of tf's Claude Code mod: the pane it opens, how it starts tf's loop, and what it tells the model (#543). The
 * other tf-mod-* specs each cover one feature on top of these.
 */
describe('oversight/tf-mod', () => {
  const mod = fileURLToPath(
    new URL('../../../packages/twilight-factory/mod', import.meta.url),
  );

  // tf's mod, in real Claude Code, in a clone of the repository the fixture answers for.
  const start = async (
    terminal: Parameters<typeof startClaude_1>[0],
    cols: number,
    fixture = 'pr-pane/recent',
    extra: Record<string, string> = {},
  ) => {
    const { log } = await wiremockRequests();
    const env = { ...wiremockEnv(fixture, log, 'gho_mod'), ...extra };
    const term = startClaude_1(terminal, await gitRepo(), mod, env, { cols });
    await expectTerminal(term.getByText(/Claude Code v\d/)).toBeVisible({
      timeout: 15_000,
    });
    return { term, log };
  };

  // One session for the tests that only read the pane or move its ring and hand the keys back (#2933).
  const shared = async (terminal: TerminalFactory) => {
    const session = await start(terminal, 160);
    await expectTerminal(
      session.term.getByText('tests running (plain)'),
    ).toBeVisible({ timeout: 15_000 });
    return session;
  };

  /** The pane opens by itself in a wide enough terminal. The mod only reads: it sends nothing but GETs to GitHub. */
  test('It shows the state of main and the issues in a pane nobody asked for', async ({
    terminal,
  }) => {
    const { term, log } = await shared(terminal);
    await expectTerminal(term.getByText('tests running (plain)')).toBeVisible({
      timeout: 15_000,
    });
    await expectTerminal(term.getByText(/#91 /)).toBeVisible();
    await expectTerminal(term.getByText(/#90 /)).toBeVisible();
    // The mod only reads: it changes nothing on GitHub.
    // The loop the mod starts reads with the mod's token, and GraphQL reads are POSTs.
    expect(
      requestLog(log).filter(
        ({ method, url, body }) =>
          url.includes('api.github.com') &&
          method !== 'GET' &&
          !(url.endsWith('/graphql') && !body.includes('mutation')),
      ),
    ).toEqual([]);
  });

  /** At 100 columns the pane doesn't open unasked, so the slash command must still open it. */
  test('It opens the pane from /twilightfactory in a terminal too narrow to seat it unasked', async ({
    terminal,
  }) => {
    const { term } = await start(terminal, 100);
    term.submit('/twilightfactory');
    await expectTerminal(term.getByText('tests running (plain)')).toBeVisible({
      timeout: 15_000,
    });
    await expectTerminal(term.getByText(/#91 /)).toBeVisible();
  });
});

/**
 * `tf` with no command opens Claude Code with tf's mod, and the mod starts tf's loop (#545). A stub `claude` on PATH records each
 * start, so the specs see the exact commands tf runs.
 */
describe('reliability/claude-code-default/claude-code-default', () => {
  // `failPlugin` makes its `plugin` commands fail, as a Claude Code without them would.
  const stubClaude = (exitCode = 0, { failPlugin = false } = {}) => {
    const dir = mkdtempSync(path.join(tmpdir(), 'tf-claude-stub-'));
    const record = path.join(dir, 'started');
    const plugin = failPlugin ? 'if [ "$1" = plugin ]; then exit 1; fi\n' : '';
    writeFileSync(
      path.join(dir, 'claude'),
      `#!/bin/sh\necho "$(pwd) $*" >> "${record}"\n${plugin}exit ${exitCode}\n`,
    );
    chmodSync(path.join(dir, 'claude'), 0o755);
    return {
      dir,
      started: () =>
        readFileSync(record, 'utf8')
          .trimEnd()
          .split('\n')
          .map(line => line.trimEnd()),
    };
  };

  const pkg = path.join(cli[1], '../..');

  const tf = (bin: string, cwd: string, ...args: string[]) =>
    spawnSync(cli[0], [...cli.slice(1), ...args], {
      cwd,
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
      encoding: 'utf8',
      timeout: 15_000,
    });

  // A session resumed outside tf (the daemon, `claude --continue`) has no `--plugin-dir`, so the mod is installed for this repo instead (#872).
  /**
   * A session resumed outside tf (the daemon, `claude --continue`) has no `--plugin-dir`, so tf installs the mod for this repo from
   * its own folder first (#872).
   */
  test('tf installs its mod for this repo, read from its own folder, then opens Claude Code in the current directory', async () => {
    const claude = stubClaude();
    const cwd = await gitRepo();
    expect(tf(claude.dir, cwd).status).toEqual(0);
    expect(claude.started()).toEqual([
      `${cwd} plugin marketplace add ${pkg} --scope local`,
      `${cwd} plugin install tf@twilight-factory --scope local`,
      cwd,
    ]);
  });

  /**
   * When the `plugin` commands fail, as on a Claude Code without them, tf still opens with the mod as a plugin folder and warns on
   * stderr.
   */
  test('tf opens Claude Code with its mod as a plugin folder when it cannot install the mod', async () => {
    const claude = stubClaude(0, { failPlugin: true });
    const cwd = await gitRepo();
    const result = tf(claude.dir, cwd);
    expect(result.status).toEqual(0);
    expect(claude.started().at(-1)).toEqual(
      `${cwd} --plugin-dir ${path.join(pkg, 'mod')}`,
    );
    expect(result.stderr).toContain('tf:');
  });

  /** tf passes Claude Code's exit code through, so scripts and shells see how the session ended. */
  test('tf exits with the code Claude Code exits with', async () => {
    const claude = stubClaude(3);
    expect(tf(claude.dir, await gitRepo()).status).toEqual(3);
  });

  /** With no `claude` on PATH, tf fails with a message that names it rather than a raw spawn error. */
  test('tf says how to start Claude Code when it is not installed', async () => {
    const empty = mkdtempSync(path.join(tmpdir(), 'tf-no-claude-'));
    const result = spawnSync(process.execPath, [cli[1]], {
      cwd: await gitRepo(),
      env: { ...process.env, PATH: empty },
      encoding: 'utf8',
      timeout: 15_000,
    });
    expect(result.status).toEqual(1);
    expect(result.stderr).toContain('claude');
  });
});

/** Claude Code loads tf's hooks module at all (#1173). */
describe('reliability/tf-mod-hooks-load', () => {
  const mod = fileURLToPath(
    new URL('../../../packages/twilight-factory/mod', import.meta.url),
  );

  /**
   * Claude Code's loader refuses the whole hooks module when $ reaches a function it can't trace to the file's top
   * level, which leaves the pane empty (#1173).
   */
  test("It loads tf's hooks module, so the pane draws the issues", async ({
    terminal,
  }) => {
    const { log } = await wiremockRequests();
    const env = { ...wiremockEnv('pr-pane/recent', log, 'gho_mod') };
    const term = startClaude_3(terminal, await gitRepo(), mod, env, {
      cols: 160,
    });
    await expectTerminal(term.getByText(/Claude Code v\d/)).toBeVisible({
      timeout: 15_000,
    });
    await expectTerminal(term.getByText(/#91 /)).toBeVisible({
      timeout: 15_000,
    });
    await expectTerminal(
      term.getByText('hooks module did not load'),
    ).notToBeVisible();
  });
});
