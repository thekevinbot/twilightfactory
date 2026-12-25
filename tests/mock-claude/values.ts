import { valueChanged } from './pane.ts';

// $.state: the mod's values, for as long as the session lasts.
const values = new Map<string, unknown>();

export const readValue = (id: string) => values.get(id);

// Lands only while the value is still `was`.
export const writeValue = (id: string, value: unknown, was: unknown) => {
  if (values.get(id) !== was) {
    return false;
  }
  values.set(id, value);
  valueChanged(id);
  return true;
};

export const dropValues = () => values.clear();
