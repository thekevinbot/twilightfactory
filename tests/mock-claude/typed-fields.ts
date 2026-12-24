import type { Control } from './elements.ts';
import { type Field, fieldOf } from './field.ts';

// What the person typed in each of the pane's fields, and the value the mod drew it with when they did.
const typed = new Map<string, Field & { drawnWith: string }>();

export const fieldIn = ({ props: { key, value = '' } }: Control): Field => typed.get(key) ?? fieldOf(value);

export const typeInto = ({ props: { key, value = '' } }: Control, field: Field) => {
  typed.set(key, { ...field, drawnWith: value });
};

// A value the mod draws anew replaces the text. Drawn from the typing itself, it leaves the caret where it is.
export const settleFields = (drawn: Control[]) => {
  for (const [key, field] of typed) {
    const control = drawn.find(({ props }) => props.key === key);
    const value = control?.props.value ?? '';
    if (control && value === field.text) {
      field.drawnWith = value;
    } else if (!control || value !== field.drawnWith) {
      typed.delete(key);
    }
  }
};
