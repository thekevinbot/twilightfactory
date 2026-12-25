// What the mod imports from 'claude-code' at run time. mod.ts bundles it in under that name.
interface Atom<T> {
  id: string;
  initial: T;
}

interface State {
  state: { read: (id: string) => unknown; write: (id: string, value: unknown, was: unknown) => boolean };
}

export const atom = <T>(ref: { plugin: string; key: string }, initial: T): Atom<T> => ({ id: `${ref.plugin}.${ref.key}`, initial });

export const read = async <T>($: State, { id, initial }: Atom<T>) => ($.state.read(id) ?? initial) as T;

// Claude Code's bound: past it, a write that others keep beating is given up.
const TRIES = 64;

// As Claude Code's own: of the updates that read the same value one lands, and the others read again. So they may land in
// another order than they were made in.
export const update = async <T>($: State, each: Atom<T>, change: (last: T) => T) => {
  for (let tries = 0; tries < TRIES; tries += 1) {
    const was = $.state.read(each.id);
    const value = change(await read($, each));
    if ($.state.write(each.id, value, was)) {
      return value;
    }
  }
  throw new Error('update: the value was written by another every time it was read, up to the bound on tries; nothing was written');
};
