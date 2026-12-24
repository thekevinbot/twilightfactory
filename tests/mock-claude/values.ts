import { valueChanged } from './pane.ts';

// $.state: the mod's values, for as long as the session lasts.
const values = new Map<string, unknown>();

export const readValue = (id: string) => values.get(id);

export const writeValue = (id: string, value: unknown) => {
  values.set(id, value);
  valueChanged(id);
};

export const dropValues = () => values.clear();
