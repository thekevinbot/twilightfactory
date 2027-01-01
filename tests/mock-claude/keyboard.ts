import { logLine } from './chat-log.ts';
import { runCommand } from './command.ts';
import type { Control } from './elements.ts';
import { type Field, edited, typed } from './field.ts';
import { raise } from './hooks.ts';
import { bodyAt } from './layout.ts';
import { takenRows } from './paint.ts';
import { byPerson } from './person.ts';
import {
  canScroll,
  controlAt,
  controlFor,
  giveKeys,
  hasKeys,
  isInPane,
  paneId,
  paneLines,
  pressControl,
  ringedControl,
  scrollBy,
  stepRing,
  tabRing,
  takeKeys,
  typeIn,
} from './pane.ts';
import { clearPrompt, pasteInPrompt, promptText, typeInPrompt } from './prompt.ts';
import { isAsking, questionKey } from './question.ts';
import { submitByPerson } from './turn.ts';
import { fieldIn } from './typed-fields.ts';

const KEYS: Record<string, string> = {
  '\u001B[A': 'up',
  '\u001B[B': 'down',
  '\u001B[C': 'right',
  '\u001B[D': 'left',
  '\u001B[H': 'home',
  '\u001B[F': 'end',
  '\r': 'return',
  '\u001B': 'escape',
  '\u007F': 'backspace',
  '\t': 'tab',
};

const CTRL_X = '\u0018';

// Claude Code gives a mod's key hook this long, then handles the key itself.
const HOOK_MS = 50;

const PASSED = Symbol('passed');

// Whether the mod left the key to Claude Code.
const passes = async (site: { component: string; requestId: string }, key: string) => {
  const e = { ...site, plugin: 'tf', key: key === ' ' ? 'space' : key, ctrl: false, meta: false, shift: /^[A-Z]$/.test(key) };
  const slow = new Promise<symbol>(resolve => {
    setTimeout(resolve, HOOK_MS, PASSED);
  });
  const answer = byPerson(() => raise<unknown>('ui.key', e, () => PASSED));
  return (await Promise.race([answer, slow])) === PASSED;
};

// What a press starts can take as long as an agent does, and the next key doesn't wait for it.
const press = (control: Control | undefined) => {
  if (control) {
    Promise.resolve(pressControl(control)).catch((error: unknown) => logLine(`press skipped: ${String(error)}`));
  }
};

const submit = async () => {
  const text = promptText();
  if (text === '') {
    return;
  }
  await clearPrompt();
  if (text.startsWith('/')) {
    await runCommand(text);
  } else {
    submitByPerson(text);
  }
};

const promptKey = async (key: string) => {
  if (!(await passes({ component: 'Prompt', requestId: 'site:prompt' }, key))) {
    return;
  }
  if (key === 'return') {
    await submit();
  } else {
    await typeInPrompt(key);
  }
};

// Whether the field took the key.
const fieldTakes = (input: Control, after: Field | undefined) => {
  const before = fieldIn(input).text;
  if (after) {
    typeIn(input, after);
    if (after.text !== before) {
      input.props.onInput?.(after.text);
    }
  }
  return after !== undefined;
};

const arrow = async (by: 1 | -1) => {
  if (canScroll()) {
    scrollBy(by);
  } else {
    await stepRing(by);
  }
};

// Claude Code's own keys in a pane.
const OWN: Record<string, () => unknown> = {
  escape: giveKeys,
  return: () => press(ringedControl()),
  tab: tabRing,
  down: () => arrow(1),
  up: () => arrow(-1),
};

const paneKey = async (key: string) => {
  if (!(await passes({ component: 'Pane', requestId: paneId() }, key))) {
    return;
  }
  const ringed = ringedControl();
  if (ringed?.type === 'Input' && fieldTakes(ringed, edited(fieldIn(ringed), key))) {
    return;
  }
  const hotkeyed = controlFor(key);
  if (OWN[key]) {
    await OWN[key]();
  } else if (hotkeyed) {
    press(hotkeyed);
  } else if (key.length === 1) {
    // Text the pane has no use for goes to the prompt, and the keys with it.
    giveKeys();
    await typeInPrompt(key);
  }
};

// Text that arrives at once, as from a paste, is no key to the mod.
const paste = async (text: string) => {
  const ringed = hasKeys() ? ringedControl() : undefined;
  if (ringed?.type === 'Input') {
    fieldTakes(ringed, typed(fieldIn(ringed), text));
    return;
  }
  if (hasKeys()) {
    giveKeys();
  }
  await pasteInPrompt(text);
};

// A click on a button presses it and leaves the ring and the keys where they are. One on a field gives it both, and one
// elsewhere in the pane gives the pane the keys.
const click = async (row: number, column: number) => {
  const body = bodyAt(takenRows(), paneLines()?.length ?? 0);
  const at = [row - body.row, column - body.column] as const;
  const control = controlAt(...at);
  if (control?.type === 'Button') {
    press(control);
  } else if (isInPane(...at)) {
    await takeKeys(control);
  }
};

const keyIn = async (key: string) => {
  if (isAsking()) {
    questionKey(key);
  } else if (hasKeys()) {
    await paneKey(key);
  } else {
    await promptKey(key);
  }
};

let chord = false;

const handle = async (input: string) => {
  const at = /^\p{Cc}\[<0;(?<column>\d+);(?<row>\d+)M$/u.exec(input)?.groups;
  if (at) {
    await click(Number(at.row) - 1, Number(at.column) - 1);
  } else if (chord) {
    chord = false;
    if (input === '\t' && !isAsking()) {
      await (hasKeys() ? giveKeys() : takeKeys());
    }
  } else if (input === CTRL_X) {
    chord = true;
  } else if (!input.startsWith('\u001B')) {
    await (input.length > 1 && !isAsking() ? paste(input) : keyIn(KEYS[input] ?? input));
  } else if (KEYS[input]) {
    await keyIn(KEYS[input]);
  }
};

const INPUTS = /\p{Cc}\[<[\d;]+[Mm]|\p{Cc}\[[A-Z]|[^\p{Cc}]+|\p{Cc}/gu;

// One key at a time, each once the last is handled.
export const listen = (quit: () => void) => {
  let typing = Promise.resolve();
  process.stdin.setRawMode(true);
  process.stdin.setEncoding('utf8').on('data', (data: string) => {
    const inputs = data.match(INPUTS) ?? [];
    for (const input of inputs) {
      if (input === '\u0003') {
        quit();
      }
      typing = typing.then(() => handle(input)).catch((error: unknown) => logLine(`key skipped: ${String(error)}`));
    }
  });
};
