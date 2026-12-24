import { giveKeys, invalidate } from './pane.ts';
import { repaint } from './repaint.ts';
import { drawMarked } from './to-ink.ts';

interface Question {
  text: string;
  options: string[];
  at: number;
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
    open = { text, options, at: 0, answer, dismiss };
    giveKeys();
    redraw();
  });

const close = () => {
  open = undefined;
  redraw();
};

const pick = ({ options, answer }: Question, at: number) => {
  const option = options[at];
  if (option !== undefined) {
    close();
    answer(option);
  }
};

export const questionKey = (key: string) => {
  if (!open) {
    return;
  }
  const last = open.options.length + OWN.length - 1;
  if (key === 'escape') {
    const { dismiss } = open;
    close();
    dismiss(new Error('dismissed'));
  } else if (key === 'up' || key === 'down') {
    open.at = Math.max(0, Math.min(last, open.at + (key === 'up' ? -1 : 1)));
    repaint();
  } else if (key === 'return') {
    pick(open, open.at);
  } else {
    pick(open, Number(key) - 1);
  }
};

// The rows it takes in place of the prompt.
export const questionRows = (columns: number): string[] => {
  if (!open) {
    return [];
  }
  const { text, options, at } = open;
  const rule = '─'.repeat(columns);
  const rows = [...options, ...OWN].map((option, i) => `${i === at ? '❯' : ' '} ${i + 1}. ${option}`);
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
