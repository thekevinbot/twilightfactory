/** Claude Code loads tf's mod and places its pane for the terminal's width. If this fails, Kevin has no pane to see tf in. */
import { beforeAll, expect } from 'vitest';
import { idleGitHub } from '../../utils/github.ts';
import { checkout } from '../../utils/repo.ts';
import { FULL_WIDTH } from '../../config.ts';
import { startClaude } from '../../utils/claude-code.ts';
import { readFileSync } from 'node:fs';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect as expectTerminal } from 'curtaincall-cli';
import { spawnSync } from 'node:child_process';
import { chmodSync } from 'node:fs';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { mainRun, seedStore } from '../../utils/store.ts';
import { describe } from 'vitest';
import { test } from 'curtaincall-cli/vitest';

const repo = 'acme/widgets';

// A checkout whose store holds open issues `titles`, keyed by number, and GitHub answering nothing.
const withIssues = async (titles: Record<number, string>) => {
  const { cwd, sha } = await checkout(repo);
  const github = await idleGitHub(repo, sha);
  await seedStore(cwd, {
    'main.json': { branch: 'main', sha },
    'runs/1.json': mainRun(1, sha),
    [`statuses/${sha}.json`]: { sha, statuses: [] },
    ...Object.fromEntries(
      Object.entries(titles).map(([number, title]) => [
        `issues/${number}.json`,
        {
          number: Number(number),
          title,
          body: '',
          state: 'open',
          labels: [],
          author: 'thekevinbot',
          url: `https://github.com/${repo}/issues/${number}`,
          createdAt: '2026-12-14T00:00:00Z',
        },
      ]),
    ),
  });
  return { cwd, github };
};

const pkg = fileURLToPath(
  new URL('../../../packages/twilight-factory', import.meta.url),
);
const cli = path.join(pkg, 'dist/cli.js');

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
  let cwd: string;
  let github: Awaited<ReturnType<typeof idleGitHub>>;
  beforeAll(async () => {
    ({ cwd, github } = await withIssues({
      91: 'Open and in review',
      90: 'Open and waiting',
    }));
    return github.stop;
  }, 60_000);

  /** The pane opens by itself in a wide enough terminal. The mod only reads: it sends nothing but GETs to GitHub. */
  test('It shows the state of main and the issues in a pane nobody asked for', async ({
    terminal,
  }) => {
    const term = await startClaude(terminal, FULL_WIDTH, {
      cwd,
      env: github.env,
    });
    await expectTerminal(term.getByText(/#91 /)).toBeVisible();
    await expectTerminal(term.getByText(/#90 /)).toBeVisible();
    expect(await github.writes()).toEqual([]);
  });

  /** At 100 columns the pane doesn't open unasked, so the slash command must still open it. */
  test('It opens the pane from /twilightfactory in a terminal too narrow to seat it unasked', async ({
    terminal,
  }) => {
    const term = await startClaude(terminal, 100, { cwd, env: github.env });
    await expectTerminal(term.getByText(/Claude Code v\d/)).toBeVisible();
    term.submit('/twilightfactory');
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

  const tf = (bin: string, cwd: string, ...args: string[]) =>
    spawnSync(process.execPath, [cli, ...args], {
      cwd,
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
      encoding: 'utf8',
      timeout: 15_000,
    });

  /**
   * A session resumed outside tf (the daemon, `claude --continue`) has no `--plugin-dir`, so tf installs the mod for this repo from
   * its own folder first (#872).
   */
  test('tf installs its mod for this repo, read from its own folder, then opens Claude Code in the current directory', async () => {
    const claude = stubClaude();
    const { cwd } = await checkout(repo);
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
    const { cwd } = await checkout(repo);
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
    expect(tf(claude.dir, (await checkout(repo)).cwd).status).toEqual(3);
  });

  /** With no `claude` on PATH, tf fails with a message that names it rather than a raw spawn error. */
  test('tf says how to start Claude Code when it is not installed', async () => {
    const empty = mkdtempSync(path.join(tmpdir(), 'tf-no-claude-'));
    const result = spawnSync(process.execPath, [cli], {
      cwd: (await checkout(repo)).cwd,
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
  /**
   * Claude Code's loader refuses the whole hooks module when $ reaches a function it can't trace to the file's top
   * level, which leaves the pane empty (#1173).
   */
  test("It loads tf's hooks module, so the pane draws the issues", async ({
    terminal,
  }) => {
    const { cwd, github } = await withIssues({ 91: 'Open and in review' });
    try {
      const term = await startClaude(terminal, FULL_WIDTH, {
        cwd,
        env: github.env,
      });
      await expectTerminal(term.getByText(/#91 /)).toBeVisible();
      await expectTerminal(
        term.getByText('hooks module did not load'),
      ).notToBeVisible();
    } finally {
      await github.stop();
    }
  });
});
