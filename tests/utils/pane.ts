import type { Locator, Terminal } from 'curtaincall-cli';
import { rung, shown } from './claude-pool.ts';

export const KEY = {
  up: '\x1b[A',
  down: '\x1b[B',
  right: '\x1b[C',
  left: '\x1b[D',
  enter: '\r',
  escape: '\x1b',
};

const KEY_REPEAT_MS = 33;

// One key after another, as fast as a held key repeats. Written at once, the second can miss the 50 ms Claude Code gives
// the pane and land in the prompt.
export const press = async (term: Terminal, ...keys: string[]) => {
  for (const key of keys) {
    term.write(key);
    await new Promise(resolve => {
      // biome-ignore lint/plugin: the pace of a held key, which waits for nothing.
      setTimeout(resolve, KEY_REPEAT_MS);
    });
  }
};

// ctrl+x tab gives the pane the keys, on the row holding `first`. The command bar is the last thing that draws, and a key
// sent before it can be lost (#985).
export const takeKeys = async (term: Terminal, first: string | RegExp) => {
  term.write('\x18');
  term.write('\t');
  await rung(term.getByText(first));
  await shown(term.getByText('x close'));
};

// For a setup hook: one key that moves the ring to `next`, pressed again if it got lost, as Claude Code drops a key the
// pane is slow to take. A test presses its own keys once.
export const step = async (term: Terminal, key: string, next: Locator) => {
  term.write(key);
  await rung(next, 3000).catch(() => {
    term.write(key);
    return rung(next, 10_000);
  });
};

// A left click on the first cell of `text`.
export const click = (term: Terminal, text: string | RegExp) => {
  const [cell] = term.getByText(text).cells;
  if (!cell) {
    throw new Error(`nothing to click: ${text}`);
  }
  const at = `${cell.col + 1};${cell.row + 1}`;
  term.write(`\x1b[<0;${at}M`);
  term.write(`\x1b[<0;${at}m`);
};
