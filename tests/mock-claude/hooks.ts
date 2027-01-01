import { AsyncLocalStorage } from 'node:async_hooks';
import { logLine } from './chat-log.ts';

export type Event = Readonly<Record<string, unknown>>;
type Next = (e: Event) => Promise<unknown>;
type Hook = ($: unknown, e: Event, next: Next) => unknown;

interface Added {
  event: string;
  matcher: Event;
  hook: Hook;
}

interface Engine {
  state: { read: (id: string) => unknown };
}

const added: Added[] = [];
let engine: Engine = { state: { read: () => undefined } };

export const engineIs = ($: Engine) => {
  engine = $;
};

// The engine for one render: it notes which values the render read in `reads`.
export const engineWith = (reads: Set<string>): Engine => ({
  ...engine,
  state: {
    ...engine.state,
    read: id => {
      reads.add(id);
      return engine.state.read(id);
    },
  },
});

export const dropHooks = () => {
  added.length = 0;
};

// What the mod's `register` is given.
export const on = (event: string, ...given: [Hook] | [Event, Hook]) => {
  const [matcher, hook] = given.length === 2 ? given : [{}, given[0]];
  added.push({ event, matcher, hook });
};

// The hook whose work led here, and whether it still runs.
const frame = new AsyncLocalStorage<{ running: boolean }>();

const inFrame = async (hook: () => unknown) => {
  const current = { running: true };
  try {
    return await frame.run(current, hook);
  } finally {
    current.running = false;
  }
};

const run = async ($: Engine, chain: Added[], e: Event, bottom: (e: Event) => unknown): Promise<unknown> => {
  const [first, ...rest] = chain;
  if (first === undefined) {
    return bottom(e);
  }
  let below: Promise<unknown> | undefined;
  const next = (changed: Event) => {
    below = run($, rest, changed, bottom);
    return below;
  };
  try {
    return await inFrame(() => first.hook($, Object.freeze(e), next));
  } catch (error) {
    // Claude Code skips a hook that fails too, but says so only in its debug log. Said in the chat, a spec's failure
    // shows it. Not its stack, which would push what Claude Code still shows there off the screen.
    logLine(`${first.event} hook skipped: ${error}`);
    return below ?? run($, rest, e, bottom);
  }
};

// A list matches any one of its values.
const matches = (matcher: Event, e: Event) => Object.entries(matcher).every(([key, value]) => [value].flat().includes(e[key]));

// Runs the event through the mod's hooks, the first added first, and then `bottom`, which is Claude Code's own part.
export const raise = <T>(event: string, e: Event, bottom: (e: Event) => T | Promise<T>, $: Engine = engine) =>
  run(
    $,
    added.filter(each => each.event === event && matches(each.matcher, e)),
    e,
    bottom,
  ) as Promise<T>;

// What a mod asks for itself. Its own hooks hear it only while the hook that asks still runs: not from a button's press, nor
// from a timer or work that outlives the hook that began it.
export const raiseByMod: typeof raise = (event, e, bottom) => (frame.getStore()?.running ? raise(event, e, bottom) : Promise.resolve(bottom(e)));
