import { watch } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { FULLSCREEN, LEAVE_FULLSCREEN } from './ansi.ts';
import { logLine } from './chat-log.ts';
import { endChildren } from './child.ts';
import { Fragment, h } from './elements.ts';
import { cutOff, engineFor } from './engine.ts';
import { dropHooks, engineIs, on, raise } from './hooks.ts';
import { listen } from './keyboard.ts';
import { bodyRoom } from './layout.ts';
import { paint, takenRows } from './paint.ts';
import { paneRoomIs } from './pane.ts';
import { paintWith, repaint } from './repaint.ts';

// A stand-in for Claude Code with tf's mod loaded. See README.md.

const quit = () => {
  endChildren();
  process.stdout.write(LEAVE_FULLSCREEN);
  // biome-ignore lint/nursery/noProcessExit: Claude Code quits with work still going.
  process.exit(0);
};

type Register = (add: typeof on) => void;

const load = async (register: Register, root: string) => {
  const $ = engineFor(root);
  engineIs($);
  register(on);
  await raise('session.start', { cwd: process.cwd(), surface: 'terminal', isInteractive: true }, ({ cwd }) => ({ cwd }));
  return $;
};

// One change is often several writes.
const SETTLED_MS = 50;

// `register` is the mod's hooks module, and `registerNow` gives the one in the `--plugin-dir` folder as it is by then. The
// mod's other files come from that folder.
export const start = async (register: Register, registerNow: (root: string) => Promise<Register>) => {
  const root = process.argv[process.argv.indexOf('--plugin-dir') + 1] ?? '';
  process.on('SIGTERM', quit).on('SIGHUP', quit);
  // What a mod leaves to fail on its own, such as a promise nobody awaits, ends nothing. Claude Code doesn't even say so.
  process.on('uncaughtException', error => logLine(`uncaught: ${error.stack}`));
  process.stdout.write(FULLSCREEN);
  paneRoomIs(asked => bodyRoom(takenRows(), asked));
  paintWith(paint);
  repaint();
  Object.assign(globalThis, { h, Fragment });
  let loaded = load(register, root);
  listen(quit);
  const reload = async () => {
    const changed = await registerNow(root);
    cutOff(await loaded);
    dropHooks();
    loaded = load(changed, root);
    logLine('reloaded');
  };
  let settling: NodeJS.Timeout | undefined;
  watch(path.join(root, 'hooks'), () => {
    clearTimeout(settling);
    settling = setTimeout(reload, SETTLED_MS);
  });
  await loaded;
};
