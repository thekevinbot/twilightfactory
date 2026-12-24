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

// What the mod's `register` is given.
export const on = (event: string, ...given: [Hook] | [Event, Hook]) => {
  const [matcher, hook] = given.length === 2 ? given : [{}, given[0]];
  added.push({ event, matcher, hook });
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
    return await first.hook($, Object.freeze(e), next);
  } catch (error) {
    // Claude Code skips a hook that fails too, but says so only in its debug log. Said in the chat, a spec's failure
    // shows it.
    logLine(`${first.event} hook skipped: ${error instanceof Error ? error.stack : error}`);
    return below ?? run($, rest, e, bottom);
  }
};

// Runs the event through the mod's hooks, the first added first, and then `bottom`, which is Claude Code's own part.
export const raise = <T>(event: string, e: Event, bottom: (e: Event) => T | Promise<T>, $: Engine = engine) =>
  run(
    $,
    added.filter(each => each.event === event && Object.entries(each.matcher).every(([key, value]) => e[key] === value)),
    e,
    bottom,
  ) as Promise<T>;
