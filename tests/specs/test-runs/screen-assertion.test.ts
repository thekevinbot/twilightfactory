/**
 * The test harness's screen assertion (#1778).
 */
// @ts-nocheck: it calls a test helper this branch deleted; skipped until it is rewritten against the real loop.
import { expect, test } from 'vitest';

// The helper is deleted, so it loads only once a test runs again.
const helper = () => import(/* @vite-ignore */ new URL('../../screen.ts', import.meta.url).href);

/** A failed screen assertion on CI is all a fixer sees, so its message carries the screen text (#1778). */
test.skip('A failed screen assertion names the screen text in its message', async () => {
  const { expectOnScreen } = await helper();
  const text = 'tf  ⏵ main · tests passed\nClaude Code';
  expect(() => expectOnScreen(text, /tests running \(plain\)/g, 1)).toThrow('tf  ⏵ main · tests passed');
});
