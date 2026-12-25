import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Terminal } from 'curtaincall-cli';
import type { TerminalFactory } from 'curtaincall-cli/vitest';
import { vi } from 'vitest';
import { REAL_CLAUDE } from '../config.ts';
import { MOCK } from '../mock-claude/build.ts';
import { runtimeDir } from './runtime-dir.ts';
import { timeLeft } from './until.ts';

const mod = fileURLToPath(
  new URL('../../packages/twilight-factory/mod', import.meta.url),
);

interface Position {
  dock: 'right' | 'bottom';
  row: number;
  col: number;
  rows: number;
  cols: number;
}

// tf's pane as drawn: where it sits on screen and the cells inside its frame.
export class ModPane {
  readonly position: Position;
  readonly region: string[][];

  constructor(screen: string[][], position: Position) {
    this.position = position;
    const { row, col, rows, cols } = position;
    this.region = screen
      .slice(row, row + rows)
      .map(cells => cells.slice(col, col + cols));
  }
}

// Found by its box lines rather than its text, which can change.
const dockedRight = (screen: string[][]): Position | undefined => {
  const width = screen[0]?.length ?? 0;
  const right = Array.from(
    { length: Math.floor(width / 2) },
    (_, i) => width - 1 - i,
  );
  const divider = right.find(
    c => screen.filter(row => row[c] === '│').length > screen.length / 2,
  );
  if (divider === undefined) {
    return undefined;
  }
  const top = screen.findIndex(cells => cells[divider] === '│');
  const run = screen.slice(top).findIndex(cells => cells[divider] !== '│');
  const rows = run < 0 ? screen.length - top : run;
  return {
    dock: 'right',
    row: top,
    col: divider + 1,
    rows,
    cols: width - 1 - divider,
  };
};
const dockedBottom = (screen: string[][]): Position | undefined => {
  const half = Math.floor(screen.length / 2);
  const found = screen
    .slice(half)
    .findIndex(
      row =>
        row.slice(0, 4).includes('╭') &&
        row.filter(cell => cell === '─').length > row.length / 2,
    );
  if (found < 0) {
    return undefined;
  }
  const top = half + found;
  const left = screen[top]?.indexOf('╭') ?? 0;
  const right = screen[top]?.indexOf('╮', left) ?? -1;
  const bottom = screen.findIndex((cells, i) => i > top && cells[left] === '╰');
  if (right < 0 || bottom < 0) {
    return undefined;
  }
  return {
    dock: 'bottom',
    row: top + 1,
    col: left + 1,
    rows: bottom - top - 1,
    cols: right - left - 1,
  };
};

const readMod = (term: Terminal) => {
  const screen = term.getViewableBuffer();
  const position = dockedRight(screen) ?? dockedBottom(screen);
  if (!position) {
    throw new Error(`tf's mod is not drawn:\n${term.toSnapshot()}`);
  }
  return new ModPane(screen, position);
};

// The mod draws a few hundred ms after Claude Code's prompt. `onMiss` runs on each miss, e.g. to press a key that
// opens the pane only once the mod has loaded.
const findMod =
  (term: Terminal) =>
  ({ onMiss }: { onMiss?: () => void } = {}) =>
    vi.waitFor(
      () => {
        try {
          return readMod(term);
        } catch (error) {
          onMiss?.();
          throw error;
        }
      },
      { timeout: timeLeft(), interval: 20 },
    );

// curtaincall's terminal takes no cwd, so `env -C` sets it.
// Panes draw only in fullscreen.
export const startClaude = async (
  terminal: TerminalFactory,
  cols: number,
  {
    cwd,
    env = {},
    plugin = mod,
    rows = 30,
    launch,
  }: {
    cwd?: string;
    env?: Record<string, string>;
    plugin?: string;
    rows?: number;
    launch?: (claude: string) => string;
  } = {},
) => {
  const dir = cwd ?? (await mkdtemp(path.join(tmpdir(), 'tf-claude-')));
  // Claude Code asks to trust a git checkout even under the image's trusted /tmp, so each start trusts its own folder.
  const config = await mkdtemp(path.join(tmpdir(), 'tf-claude-config-'));
  await writeFile(
    path.join(config, '.claude.json'),
    JSON.stringify({
      hasCompletedOnboarding: true,
      hasSeenAutoDefaultNotice: true,
      theme: 'dark',
      projects: { [dir]: { hasTrustDialogAccepted: true } },
    }),
  );
  // tf's loop listens on a socket named for the repo, so specs on the same repo name would share one.
  const runtime = runtimeDir();
  const program = REAL_CLAUDE ? 'claude' : `node ${MOCK}`;
  const claude = `${program} --plugin-dir ${plugin}`;
  const command = launch ? `bash -c '${launch(claude)}'` : claude;
  const term = terminal(`env -C ${dir} ${command}`, {
    cols,
    rows,
    env: {
      CLAUDE_CONFIG_DIR: config,
      XDG_RUNTIME_DIR: runtime,
      CLAUDE_CODE_NO_FLICKER: '1',
      ANTHROPIC_BASE_URL: 'https://anthropic.test',
      ANTHROPIC_AUTH_TOKEN: 'test',
      // Each start's config is new, so Claude Code would clone its plugin marketplace into it every time.
      CLAUDE_CODE_DISABLE_OFFICIAL_MARKETPLACE_AUTOINSTALL: '1',
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
      // A model with effort levels has Claude Code show its effort on the notification bar for about ten seconds after
      // it starts, and the mod's lines on the bar wait behind it.
      ANTHROPIC_MODEL: 'claude-haiku-4-5',
      ...env,
    },
  });
  return Object.assign(term, { findMod: findMod(term), runtime });
};
