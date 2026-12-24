import { repaint } from './repaint.ts';
import { drawBoxed } from './to-ink.ts';

const SHOWN_MS = 4000;
const WIDTH = 44;

interface Options {
  timeoutMs?: number;
  // On the one line by the prompt, rather than in a box over the chat.
  place?: 'bar';
}

const boxes = new Set<{ text: string }>();
let bar: { text: string } | undefined;

// $.ui.toast: a box over the chat's top right for a while, under those already there, or a line by the prompt in place of
// the last one.
export const toast = (text: string, { timeoutMs = SHOWN_MS, place }: Options = {}) => {
  const one = { text };
  if (place === 'bar') {
    bar = one;
  } else {
    boxes.add(one);
  }
  setTimeout(() => {
    boxes.delete(one);
    bar = bar === one ? undefined : bar;
    repaint();
  }, timeoutMs);
  repaint();
};

// The rows of every box up, from the top, each with where it starts in a chat this wide.
export const toastRows = (columns: number) =>
  [...boxes].flatMap(({ text }) => {
    const rows = drawBoxed(['tf', text], Math.min(WIDTH, columns));
    return rows.map(row => ({ row, column: columns - (rows[0]?.length ?? 0) }));
  });

// The line by the prompt, against the chat's right edge.
export const barRow = (columns: number) => (bar ? [`${bar.text}  `.padStart(columns)] : []);
