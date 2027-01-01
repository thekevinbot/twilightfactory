import { setImmediate } from 'node:timers/promises';
import { type Child, type Control, controls } from './elements.ts';
import type { Field } from './field.ts';
import { engineWith, raise, raiseByMod } from './hooks.ts';
import { type Room, docked, seats } from './layout.ts';
import { byPerson } from './person.ts';
import { repaint } from './repaint.ts';
import { type Rect, drawTree } from './to-ink.ts';
import { fieldIn, settleFields, typeInto } from './typed-fields.ts';

// The mod's one pane: its tree as last rendered, which control the keys are on (the ring), and how far it is scrolled.

const FOCUS_WAIT_MS = 500;

let id = '';
let title = '';
let placed = false;
let askedBefore = false;
let focused = false;
// The rows the mod last asked for.
let askedRows = Number.POSITIVE_INFINITY;
let roomFor: (asked: number) => Room = () => ({ columns: 0, rows: 0 });
const room = () => roomFor(askedRows);

let tree: Child | undefined;
let order: Control[] = [];
const NOWHERE = -1;
// Claude Code keeps the ring by its place among the controls, not by what is drawn there. It starts nowhere.
let ring = NOWHERE;
let ringMoves = 0;
// Whether a control with `autoFocus` gets the ring: only until the ring first moves after the pane takes the keys.
let mayAutoFocus = false;
// The ring's way to that control.
let autoFocusing: Promise<unknown> | undefined;
// What waits for the next frame.
let waiting: (() => void)[] = [];
let scroll = 0;
let lines: string[] = [];
// Where each control of `order` is.
let rects: (Rect | undefined)[] = [];
// What `lines` and `rects` were drawn from.
let drawnFrom = '';
let readByRender = new Set<string>();
let stale = false;
let rendering: Promise<void> | undefined;

export const paneRoomIs = (each: (asked: number) => Room) => {
  roomFor = each;
};

export const hasKeys = () => focused;
export const paneId = () => id;
export const panes = () => (id === '' ? [] : [{ id, title, isPlaced: placed }]);
export const ringedControl = () => order[ring];
const ringedRect = () => rects[ring];
export const controlFor = (hotkey: string) => order.find(({ props }) => props.hotkey === hotkey);
export const canScroll = () => lines.length > room().rows;

// The rows of the pane that show, at most what it has room for.
export const paneLines = () => (placed && tree !== undefined ? lines.slice(scroll, scroll + room().rows) : undefined);

const clamped = (to: number) => Math.max(0, Math.min(to, lines.length - room().rows));

const paintPane = () => {
  if (!placed || tree === undefined) {
    return;
  }
  const { columns, rows } = room();
  // The mod often renders what it did before, which Ink takes 5 ms to draw.
  const from = JSON.stringify([tree, columns, rows, focused && ring, order.map(fieldIn)]);
  if (from !== drawnFrom) {
    drawnFrom = from;
    ({ lines, rects } = drawTree(tree, { columns, rows: docked ? rows : 0 }, { ringed: focused ? ringedControl() : undefined, fieldOf: fieldIn }));
  }
  scroll = clamped(scroll);
  repaint();
};

export const typeIn = (control: Control, field: Field) => {
  typeInto(control, field);
  paintPane();
};

export const scrollBy = (by: number) => {
  scroll = clamped(scroll + by);
  repaint();
};

// Whatever is drawn at the ring's place now has it. With nothing there it goes nowhere, and stays there.
const settleRing = () => {
  ring = ringedControl() ? ring : NOWHERE;
};

type Origin = { kind: 'person' } | { kind: 'plugin'; name: string };

const MOD: Origin = { kind: 'plugin', name: 'tf' };

const keepInView = () => {
  const rect = ringedRect();
  if (rect) {
    scroll = clamped(Math.max(rect.row + rect.height - room().rows, Math.min(scroll, rect.row)));
  }
};

// Two controls may share a key: a person's move goes to the one at the `place` they went to, the mod's to the first.
// A move to no key takes the ring nowhere.
const ringOn = (key: string | undefined, place: number) => {
  const at = order[place]?.props.key === key ? place : order.findIndex(({ props }) => props.key === key);
  if (at === NOWHERE && key !== undefined) {
    return { deny: `no element "${key}"` };
  }
  ring = at;
  ringMoves += 1;
  mayAutoFocus = false;
  keepInView();
  paintPane();
  return {};
};

// A move loses to one made since it was asked for.
const moveRing = (key: string | undefined, origin: Origin, { raised = raise, moves = ringMoves, place = NOWHERE } = {}) =>
  raised<{ deny?: string }>('ui.focus', { component: 'Pane', requestId: id, plugin: 'tf', element: key, origin }, e =>
    ringMoves === moves ? ringOn(e.element as string | undefined, place) : { deny: 'the focus moved meanwhile' },
  );

// A move of the mod's own that waited for the same frame goes first.
const autoFocus = async () => {
  await setImmediate();
  const asking = order.find(({ props }) => props.autoFocus);
  if (focused && mayAutoFocus && asking) {
    mayAutoFocus = false;
    await moveRing(asking.props.key, MOD);
  }
};

const render = async () => {
  const reads = new Set<string>();
  const { columns, rows } = room();
  const props = {
    title,
    isFocused: focused,
    bodyColumns: columns,
    placement: docked ? 'dock' : 'inline',
    scroll: { offset: scroll, bodyRows: rows },
    view: {},
  };
  const e = { surface: 'terminal', component: 'Pane', requestId: id, props };
  const drawn = await raise<Child | undefined>('ui.render', e, () => undefined, engineWith(reads));
  readByRender = reads;
  // A render that failed leaves the last one up.
  if (drawn !== undefined) {
    tree = drawn;
    order = controls(drawn);
    settleRing();
    settleFields(order);
  }
  paintPane();
  const woken = waiting;
  waiting = [];
  for (const wake of woken) {
    wake();
  }
  if (mayAutoFocus) {
    autoFocusing = autoFocus();
  }
};

const renderAll = async () => {
  while (stale) {
    stale = false;
    await render();
  }
  rendering = undefined;
};

// Draws the pane anew. All that ask while it draws get one more draw between them.
export const invalidate = () => {
  if (placed) {
    stale = true;
    rendering ??= renderAll();
  }
};

export const valueChanged = (atom: string) => {
  if (readByRender.has(atom) || rendering !== undefined) {
    invalidate();
  }
};

const focusByPerson = (key: string | undefined, place: number) => moveRing(key, { kind: 'person' }, { place });
const focusPlace = (place: number) => focusByPerson(order[place]?.props.key, place);

// Tab: on from the last control the ring goes nowhere.
export const tabRing = async () => {
  if (order.length > 0) {
    await focusPlace(ring + 1);
  }
};

// Down and Up: in the order the controls are drawn, and round from either end. Nowhere comes before the first.
export const stepRing = async (by: 1 | -1) => {
  if (order.length > 0) {
    const from = ring === NOWHERE && by < 0 ? 0 : ring;
    await focusPlace((from + by + order.length) % order.length);
  }
};

const isDrawn = (key: string) => order.some(({ props }) => props.key === key);

const nextFrame = (atMost: number) =>
  new Promise<void>(resolve => {
    waiting.push(resolve);
    setTimeout(resolve, atMost);
  });

// Resolves in the frame that draws it, before anything else that waits for the frame.
const onceDrawn = async (key: string) => {
  const until = Date.now() + FOCUS_WAIT_MS;
  while (!isDrawn(key) && Date.now() < until) {
    await nextFrame(until - Date.now());
  }
  return isDrawn(key);
};

// The mod's own move. It waits a while for an element not drawn yet.
export const focusByMod = async (key: string) => {
  const moves = ringMoves;
  if (!focused) {
    return { deny: 'the pane does not have the keys' };
  }
  if (!(await onceDrawn(key))) {
    return { deny: `no element "${key}"` };
  }
  mayAutoFocus = false;
  return moveRing(key, MOD, { raised: raiseByMod, moves });
};

export const giveKeys = () => {
  focused = false;
  ring = NOWHERE;
  invalidate();
  paintPane();
};

// A click on a field gives it the keys.
export const takeKeys = async (clicked?: Control) => {
  if (!placed) {
    return;
  }
  if (!focused) {
    focused = true;
    mayAutoFocus = clicked === undefined;
    invalidate();
    paintPane();
    await rendering;
    await autoFocusing;
  }
  if (clicked) {
    await focusByPerson(clicked.props.key, order.indexOf(clicked));
  }
};

interface Ask {
  person: boolean;
  focus: boolean;
}

export const openPane = async (pane: { id: string; title: string; rows?: number | undefined }, { person, focus }: Ask) => {
  if (!(placed || seats(person, askedBefore))) {
    return { isPlaced: false, reason: 'the terminal is too narrow for a pane nobody asked for' };
  }
  askedBefore ||= person;
  ({ id, title, rows: askedRows = Number.POSITIVE_INFINITY } = pane);
  placed = true;
  invalidate();
  if (focus) {
    // The mod is answered before the ring moves.
    void takeKeys();
  }
  return { isPlaced: true };
};

export const pressControl = (control: Control) => {
  const { type, props } = control;
  return byPerson(() => (type === 'Button' ? props.onPress?.({ element: props.key }) : props.onSubmit?.(fieldIn(control).text)));
};

export const isInPane = (row: number, column: number) =>
  placed && row >= 0 && column >= 0 && row < (docked ? room().rows : Math.min(room().rows, lines.length));

// The control drawn at a cell of the pane's body. One drawn later is on top.
export const controlAt = (row: number, column: number) =>
  order.findLast((_, place) => {
    const rect = rects[place];
    return rect && row + scroll >= rect.row && row + scroll < rect.row + rect.height && column >= rect.column && column < rect.column + rect.width;
  });
