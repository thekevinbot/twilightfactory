import { type Field, edited, fieldOf, typed } from './field.ts';
import { raise } from './hooks.ts';
import { repaint } from './repaint.ts';

// What the person has typed in the prompt.
let field: Field = fieldOf('');

export const promptText = () => field.text;

export const clearPrompt = async () => {
  field = fieldOf('');
  repaint();
  await raise('prompt.change', { text: '', cursor: 0, origin: { kind: 'clear' } }, e => ({ text: e.text }));
};

const edit = async (after: Field, key: string | undefined, inputText: string) => {
  const { text, cursor } = field;
  const typing = { origin: { kind: 'composer' }, key, text, cursor, start: cursor, end: cursor, inputText };
  field = await raise('prompt.edit', typing, () => after);
  repaint();
};

export const typeInPrompt = async (key: string) => {
  const after = edited(field, key);
  if (after) {
    await edit(after, key, key.length === 1 ? key : '');
  }
};

export const pasteInPrompt = (text: string) => edit(typed(field, text), undefined, text);
