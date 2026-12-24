// The text a person types in the prompt or in one of the pane's fields, and their caret in it.
export interface Field {
  text: string;
  cursor: number;
}

export const fieldOf = (text: string): Field => ({ text, cursor: text.length });

export const typed = ({ text, cursor }: Field, input: string): Field => ({
  text: text.slice(0, cursor) + input + text.slice(cursor),
  cursor: cursor + input.length,
});

const EDITS: Record<string, (field: Field) => Field> = {
  backspace: ({ text, cursor }) => (cursor === 0 ? { text, cursor } : { text: text.slice(0, cursor - 1) + text.slice(cursor), cursor: cursor - 1 }),
  left: ({ text, cursor }) => ({ text, cursor: Math.max(0, cursor - 1) }),
  right: ({ text, cursor }) => ({ text, cursor: Math.min(text.length, cursor + 1) }),
  home: ({ text }) => ({ text, cursor: 0 }),
  end: ({ text }) => fieldOf(text),
};

// The field after `key`, or nothing for a key that isn't text.
export const edited = (field: Field, key: string): Field | undefined => EDITS[key]?.(field) ?? (key.length === 1 ? typed(field, key) : undefined);
