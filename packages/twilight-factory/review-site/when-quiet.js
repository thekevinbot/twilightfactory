const CHECK_MS = 100;
const QUIET_MS = 1000;
// Chromium sometimes never calls back on a quiet page unless it is told how long to wait.
const IDLE_WAIT_MS = 1000;
const TOUCHES = ['pointerdown', 'keydown', 'wheel'];

// What still waits for its content: the mod pane before its first read, a tab's grey shapes or "Loading…", and a flowchart being drawn.
const pending = () =>
  document.querySelector('.tab:not([hidden]) :is([aria-busy="true"], .diagram:empty)') !== null ||
  [...document.querySelectorAll('.tab:not([hidden]) .empty')].some(({ textContent }) => /^loading…$/i.test(textContent));

// Runs `start` once the open tab has shown its content and nobody has touched the page for a second. VS Code's start
// holds the page for up to two seconds on a busy machine, and a click in that time waits for it (#3396).
export const whenQuiet = start => {
  let since = Date.now();
  const touched = () => {
    since = Date.now();
  };
  for (const touch of TOUCHES) {
    globalThis.addEventListener(touch, touched, { capture: true, passive: true });
  }
  const checking = setInterval(() => {
    if (pending()) {
      touched();
    }
    if (Date.now() - since < QUIET_MS) {
      return;
    }
    clearInterval(checking);
    for (const touch of TOUCHES) {
      globalThis.removeEventListener(touch, touched, { capture: true });
    }
    const idle = globalThis.requestIdleCallback ?? (callback => callback());
    idle(start, { timeout: IDLE_WAIT_MS });
  }, CHECK_MS);
};
