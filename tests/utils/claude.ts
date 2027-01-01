import {
  type Locator,
  type Terminal,
  expect as expectTerminal,
} from 'curtaincall-cli';
import { createTerminalFactory } from 'curtaincall-cli/vitest';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  type TestContext,
  vi,
} from 'vitest';
import { FULL_WIDTH } from '../config.ts';
import { startClaude } from './claude-code.ts';
import { idleGitHub } from './github.ts';
import { runLoop, tfStatus } from './loop.ts';
import { answeringModel } from './model.ts';
import { checkout } from './repo.ts';
import { mainRun, seedStore } from './store.ts';
import { timeLeft } from './until.ts';

export const repo = 'acme/widgets';
const BOOT_MS = 60_000;

// curtaincall's own wait polls every 100ms, a tenth of a spec's budget.
export const shown = (locator: Locator, timeout = timeLeft()) =>
  vi
    .waitFor(
      () => {
        if (!locator.isVisible()) {
          throw new Error('not shown');
        }
      },
      { timeout, interval: 10 },
    )
    // Its error names the text and prints the screen.
    .catch(() => expectTerminal(locator).toBeVisible({ timeout: 0 }));

export const gone = (term: Terminal, text: string | RegExp) =>
  vi.waitFor(
    () => {
      if (term.getByText(text).isVisible()) {
        throw new Error(`still shown: ${text}`);
      }
    },
    { timeout: timeLeft(), interval: 10 },
  );

// Shown in reverse video, as the pane marks the item the keyboard is on.
export const rung = (locator: Locator, timeout = timeLeft()) =>
  vi.waitFor(
    () =>
      expectTerminal(locator).toHaveStyle({ reverse: true }, { timeout: 0 }),
    { timeout, interval: 10 },
  );

export const unrung = (locator: Locator, timeout = timeLeft()) =>
  vi.waitFor(
    () =>
      expectTerminal(locator).toHaveStyle({ reverse: false }, { timeout: 0 }),
    { timeout, interval: 10 },
  );

// An open issue, as the sync writes it: spread into seedStore's files.
export const openIssue = (
  number: number,
  title: string,
  fields: Record<string, unknown> = {},
) => ({
  [`issues/${number}.json`]: {
    number,
    title,
    body: '',
    state: 'open',
    labels: [],
    author: 'thekevinbot',
    url: `https://github.com/${repo}/issues/${number}`,
    createdAt: '2026-12-14T00:00:00Z',
    ...fields,
  },
});

interface World {
  cwd: string;
  sha: string;
  files?: Record<string, unknown>;
}

type Term = Awaited<ReturnType<typeof startClaude>>;

interface Options {
  env?: Record<string, string>;
  // The model answers after this many ms. Without it, no model answers.
  modelDelayMs?: number;
  plugin?: string;
  // The checkout Claude Code opens in, when it needs more than one commit on main, and any store files beside the idle
  // repository's. The rest a test seeds itself.
  world?: () => Promise<World>;
  columns?: number;
  rows?: number;
  // The bash that starts Claude Code, given its command, to run it under another process name.
  launch?: (claude: string) => string;
  // What GitHub holds beside the idle repository.
  gitHub?: Parameters<typeof idleGitHub>[2];
  // An older session's loop runs in the checkout first, so this session isn't the one that writes.
  behindOlder?: boolean;
  // What says it has started: the pane showing main as passing, unless given.
  started?: (term: Term) => Promise<unknown>;
}

// One Claude Code, for a spec whose tests all read what a single session did. The caller purges it.
export const bootClaude = async ({
  env,
  modelDelayMs,
  plugin,
  world = () => checkout(repo),
  columns = FULL_WIDTH,
  rows,
  launch,
  gitHub,
  behindOlder = false,
  started = term => shown(term.getByText(/🟢\s+passing/), BOOT_MS / 2),
}: Options = {}) => {
  const { cwd, sha, files: extra }: World = await world();
  const github = await idleGitHub(repo, sha, gitHub);
  const terminals: Terminal[] = [];
  let older: Awaited<ReturnType<typeof runLoop>> | undefined;
  const purge = async () => {
    older?.stop();
    await Promise.all(terminals.map(each => each.kill()));
    await github.stop();
  };
  try {
    const model =
      modelDelayMs === undefined
        ? {}
        : await answeringModel(github.token, { delayMs: modelDelayMs });
    await seedStore(cwd, {
      'main.json': { branch: 'main', sha },
      'runs/1.json': mainRun(1, sha),
      [`statuses/${sha}.json`]: { sha, statuses: [] },
      ...extra,
    });
    if (behindOlder) {
      older = await runLoop(cwd, github.env, { answers: false });
      await tfStatus(cwd, older.env, BOOT_MS / 4);
    }
    const term = await startClaude(createTerminalFactory(terminals), columns, {
      cwd,
      env: { ...github.env, ...older?.env, ...model, ...env },
      plugin,
      rows,
      launch,
    });
    await started(term);
    return {
      cwd,
      sha,
      github,
      term,
      purge,
      closeOlder: () => older?.stop(),
      // For a `tf` command to reach this session's loop.
      env: { ...github.env, XDG_RUNTIME_DIR: term.runtime, ...older?.env },
      seed: (files: Record<string, unknown>) => seedStore(cwd, files),
    };
  } catch (error) {
    await purge();
    throw error;
  }
};

const booted = (options: Options) => {
  let claude: Awaited<ReturnType<typeof bootClaude>> | undefined;
  return {
    boot: async () => {
      claude = await bootClaude(options);
    },
    // A failed test's output ends with the screen it saw.
    print: ({ task }: Pick<TestContext, 'task'>) => {
      if (claude && task.result?.errors?.length) {
        process.stdout.write(
          `The screen as "${task.name}" failed:\n${claude.term.toSnapshot()}\n`,
        );
      }
    },
    purge: async () => {
      await claude?.purge();
      claude = undefined;
    },
    current: () => {
      if (!claude) {
        throw new Error('no Claude Code yet: it boots in a hook');
      }
      return claude;
    },
  };
};

// One Claude Code per test, with tf's mod drawn and its loop running in an idle checkout of its own. It boots in a hook, so
// a test's second goes to what it checks.
export const claudePerTest = (options: Options = {}) => {
  const claude = booted(options);
  beforeEach(claude.boot, BOOT_MS);
  afterEach(async ({ task }) => {
    claude.print({ task });
    await claude.purge();
  }, BOOT_MS);
  return claude.current;
};

// One Claude Code for a whole describe, whose tests only read its screen.
export const sharedClaude = (options: Options = {}) => {
  const claude = booted(options);
  beforeAll(claude.boot, BOOT_MS);
  afterEach(claude.print);
  afterAll(claude.purge, BOOT_MS);
  return claude.current;
};
