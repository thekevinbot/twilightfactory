// What the mod imports from 'claude-code' at run time. mod.ts bundles it in under that name.
interface Atom<T> {
  id: string;
  initial: T;
}

interface State {
  state: { read: (id: string) => unknown; write: (id: string, value: unknown) => void };
}

export const atom = <T>(ref: { plugin: string; key: string }, initial: T): Atom<T> => ({ id: `${ref.plugin}.${ref.key}`, initial });

const valueIn = <T>($: State, { id, initial }: Atom<T>) => ($.state.read(id) ?? initial) as T;

export const read = async <T>($: State, each: Atom<T>) => valueIn($, each);

export const update = async <T>($: State, each: Atom<T>, change: (last: T) => T) => {
  const value = change(valueIn($, each));
  $.state.write(each.id, value);
  return value;
};
