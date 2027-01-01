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
let room: () => Room = () => ({ columns: 0, rows: 0 });

let tree: Child | undefined;
let order: Control[] = [];
// Claude Code keeps the ring by its place among the controls, not by what is drawn there.
let ring = 0;
let ringMoves = 0;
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

export const paneRoomIs = (each: () => Room) => {
  room = each;
};

export const hasKeys = () => focused;
export const paneId = () => id;
export const panes = () => (id === '' ? [] : [{ id, title, isPlaced: placed }]);
export const ringedControl = () => order[ring];
export const controlBeside = (by: 1 | -1) => order[ring + by];
const ringedRect = () => rects[ring];
// The nearest control on the next row that has one, up or down.
export const controlAcross = (by: 1 | -1) => {
  const from = ringedRect();
  const away = (rect: Rect) => (from ? [(rect.row - from.row) * by, Math.abs(rect.column - from.column)] : [0, 0]);
  const [nearest] = order
    .flatMap((control, place) => {
      const rect = rects[place];
      const [rows = 0, columns = 0] = rect ? away(rect) : [];
      return rows > 0 ? [{ control, rows, columns }] : [];
    })
    .sort((one, other) => one.rows - other.rows || one.columns - other.columns);
  return nearest?.control;
};
export const controlFor = (hotkey: string) => order.find(({ props }) => props.hotkey === hotkey);
export const canScroll = () => lines.length > room().rows;

// The rows of the pane that show, at most what it has room for.
export const paneLines = () => (placed && tree !== undefined ? lines.slice(scroll, scroll + room().rows) : undefined);

const clamped = (to: number) => Math.max(0, Math.min(to, lines.length - room().rows));

const paintPane = () => {
  if (!placed || tree === undefined) {
    return;
  }
  const { columns } = room();
  // The mod often renders what it did before, which Ink takes 5 ms to draw.
  const from = JSON.stringify([tree, columns, focused && ring, order.map(fieldIn)]);
  if (from !== drawnFrom) {
    drawnFrom = from;
    ({ lines, rects } = drawTree(tree, columns, { ringed: focused ? ringedControl() : undefined, fieldOf: fieldIn }));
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

// Whatever is drawn at the ring's place now has it.
const settleRing = () => {
  ring = Math.max(0, Math.min(ring, order.length - 1));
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

const keepInView = () => {
  const rect = ringedRect();
  if (rect) {
    scroll = clamped(Math.max(rect.row + rect.height - room().rows, Math.min(scroll, rect.row)));
  }
};

// Two controls may share a key: a person's move goes to the one at the `place` they went to, the mod's to the first.
const ringOn = (key: string, place: number) => {
  const at = order[place]?.props.key === key ? place : order.findIndex(({ props }) => props.key === key);
  if (at < 0) {
    return { deny: `no element "${key}"` };
  }
  ring = at;
  ringMoves += 1;
  keepInView();
  paintPane();
  return {};
};

type Origin = { kind: 'person' } | { kind: 'plugin'; name: string };

const MOD: Origin = { kind: 'plugin', name: 'tf' };

// A move loses to one made since it was asked for.
const moveRing = (key: string, origin: Origin, { raised = raise, moves = ringMoves, place = -1 } = {}) =>
  raised<{ deny?: string }>('ui.focus', { component: 'Pane', requestId: id, plugin: 'tf', element: key, origin }, e =>
    ringMoves === moves ? ringOn(String(e.element), place) : { deny: 'the focus moved meanwhile' },
  );

export const focusByPerson = async (control: Control | undefined) => {
  if (control) {
    await moveRing(control.props.key, { kind: 'person' }, { place: order.indexOf(control) });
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
  return moveRing(key, MOD, { raised: raiseByMod, moves });
};

export const giveKeys = () => {
  focused = false;
  invalidate();
  paintPane();
};

// The keys go to the field clicked, or else to the element that asks for them.
export const takeKeys = async (clicked?: Control) => {
  if (!placed) {
    return;
  }
  if (!focused) {
    const moves = ringMoves;
    focused = true;
    invalidate();
    paintPane();
    await rendering;
    const first = order.find(({ props }) => props.autoFocus);
    if (first && !clicked) {
      await moveRing(first.props.key, MOD, { moves });
    }
  }
  await focusByPerson(clicked);
};

interface Ask {
  person: boolean;
  focus: boolean;
}

export const openPane = async (pane: { id: string; title: string }, { person, focus }: Ask) => {
  if (!(placed || seats(person, askedBefore))) {
    return { isPlaced: false, reason: 'the terminal is too narrow for a pane nobody asked for' };
  }
  askedBefore ||= person;
  ({ id, title } = pane);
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

// The control drawn at a cell of the pane's body. One drawn later is on top.
export const controlAt = (row: number, column: number) =>
  order.findLast((_, place) => {
    const rect = rects[place];
    return rect && row + scroll >= rect.row && row + scroll < rect.row + rect.height && column >= rect.column && column < rect.column + rect.width;
  });
