import type { EngineInterface } from 'claude-code';

import { PANE, session } from './pane';

// A timer outlives the key's dispatch, and a focus raised within it is the key's own.
const REFOCUS_MS = 50;

const RING_TRIES = 20;
const RING_RETRY_MS = 100;

// Rings `keyNow`'s key once a popover or the search field has opened or closed, while `isStill` so: an answer that comes
// after Escape must not take the ring back into the closed popover (#3396).
// Claude Code skips the pane's own ui.focus hook for a focus the mod raises off a key, so the ring is recorded here.
// Under load the engine's own move on the popover's redraw can land first and deny ours, which left the ring off ⚙
// after Esc (#3184), so a denied ring is tried again until a key moves it or the popover opens or closes again.
export function refocus($: EngineInterface, keyNow: () => string | undefined, isStill: () => Promise<boolean>, then?: () => Promise<unknown>) {
  const { keyMoves } = session;
  $.clock.after(REFOCUS_MS, async () => {
    for (let tries = 0; tries < RING_TRIES && session.keyMoves === keyMoves && (await isStill()); tries += 1) {
      const key = keyNow();
      if (key === undefined) {
        return;
      }
      session.ringed = key;
      const { deny } = await $.ui.focus({ requestId: PANE, key }).catch((error: unknown) => ({ deny: String(error) }));
      if (deny === undefined) {
        session.ringed = key;
        break;
      }
      await $.clock.sleep(RING_RETRY_MS);
    }
    await then?.();
  });
}
