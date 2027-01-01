import { giveKeys, invalidate } from './pane.ts';
import { repaint } from './repaint.ts';
import { drawMarked } from './to-ink.ts';

interface Question {
  text: string;
  options: string[];
  answer: (option: string) => void;
  dismiss: (error: Error) => void;
}

// Claude Code adds these two to every question. The mock answers neither.
const OWN = ['Type something.', 'Chat about this'];

let open: Question | undefined;

export const isAsking = () => open !== undefined;

// The pane's room changes as a question takes the prompt's place.
const redraw = () => {
  invalidate();
  repaint();
};

// $.ui.ask: the option picked. Escape rejects it. The pane doesn't get the keys back after.
export const ask = (text: string, options: string[]) =>
  new Promise<string>((answer, dismiss) => {
    open = { text, options, answer, dismiss };
    giveKeys();
    redraw();
  });

const close = () => {
  open = undefined;
  redraw();
};

// Enter picks the first option, as no spec moves to another.
export const questionKey = (key: string) => {
  const asked = open;
  if (asked && key === 'escape') {
    close();
    asked.dismiss(new Error('dismissed'));
  } else if (asked && key === 'return') {
    close();
    asked.answer(asked.options[0] ?? '');
  }
};

// The rows it takes in place of the prompt.
export const questionRows = (columns: number): string[] => {
  if (!open) {
    return [];
  }
  const { text, options } = open;
  const rule = '─'.repeat(columns);
  const rows = [...options, ...OWN].map((option, i) => `${i === 0 ? '❯' : ' '} ${i + 1}. ${option}`);
  return [
    rule,
    ' ☐ Plugin',
    '',
    ...drawMarked('', text, columns),
    '',
    ...rows.slice(0, -1),
    rule,
    ...rows.slice(-1),
    '',
    'Enter to select · ↑/↓ to navigate · Esc to cancel',
  ];
};
