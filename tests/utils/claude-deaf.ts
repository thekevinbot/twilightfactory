// biome-ignore lint/plugin: Claude Code gives no sign of any of these.
import { setTimeout as sleep } from 'node:timers/promises';

// What Claude Code does by the clock and shows nowhere on the screen, so there is nothing to wait for but the time. For
// hooks only (#3658).

// It ignores clicks and keys for 300 ms after a view mounts.
export const viewTakesInput = () => sleep(400);

// It drops an answer for about 0.6 s after a question draws (#3465).
export const questionTakesAnswer = () => sleep(800);

// A pane left sooner after it opened never lost the keys, as one Kevin has read does.
export const viewIsRead = () => sleep(1000);
