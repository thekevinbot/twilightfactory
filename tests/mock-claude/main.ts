import process from 'node:process';
import { FULLSCREEN, LEAVE_FULLSCREEN } from './ansi.ts';
import { endChildren } from './child.ts';
import { Fragment, h } from './elements.ts';
import { engineFor } from './engine.ts';
import { engineIs, on, raise } from './hooks.ts';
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

// `register` is the mod's hooks module. Its other files come from the `--plugin-dir` folder.
export const start = async (register: (add: typeof on) => void) => {
  const root = process.argv[process.argv.indexOf('--plugin-dir') + 1] ?? '';
  process.on('SIGTERM', quit).on('SIGHUP', quit);
  process.stdout.write(FULLSCREEN);
  paneRoomIs(() => bodyRoom(takenRows()));
  paintWith(paint);
  repaint();
  Object.assign(globalThis, { h, Fragment });
  engineIs(engineFor(root));
  register(on);
  listen(quit);
  await raise('session.start', { cwd: process.cwd(), surface: 'terminal', isInteractive: true }, ({ cwd }) => ({ cwd }));
};
