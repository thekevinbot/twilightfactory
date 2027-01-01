// What the mod imports from 'claude-code' at run time. mod.ts bundles it in under that name.
interface Atom<T> {
  id: string;
  initial: T;
  shape: string | undefined;
}

interface Shaped {
  shape: string;
  value: unknown;
}

interface State {
  state: { read: (id: string) => unknown; write: (id: string, value: unknown, was: unknown) => boolean };
}

export const atom = <T>(ref: { plugin: string; key: string }, initial: T, { shape }: { shape?: string } = {}): Atom<T> => ({
  id: `${ref.plugin}.${ref.key}`,
  initial,
  shape,
});

// A value is kept with its atom's shape, and reads as absent to an atom that names another.
const unwrapped = <T>({ initial, shape }: Atom<T>, kept: unknown) => {
  if (shape === undefined) {
    return (kept ?? initial) as T;
  }
  const shaped = kept as Shaped | undefined;
  return (shaped?.shape === shape ? shaped.value : initial) as T;
};

export const read = async <T>($: State, each: Atom<T>) => unwrapped(each, $.state.read(each.id));

// Claude Code's bound: past it, a write that others keep beating is given up.
const TRIES = 64;

// As Claude Code's own: of the updates that read the same value one lands, and the others read again. So they may land in
// another order than they were made in.
export const update = async <T>($: State, each: Atom<T>, change: (last: T) => T) => {
  for (let tries = 0; tries < TRIES; tries += 1) {
    const was = $.state.read(each.id);
    const value = change(await read($, each));
    if ($.state.write(each.id, each.shape === undefined ? value : { shape: each.shape, value }, was)) {
      return value;
    }
  }
  throw new Error('update: the value was written by another every time it was read, up to the bound on tries; nothing was written');
};
