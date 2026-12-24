import { type Child, type Control, controls } from './elements.ts';
import type { Field } from './field.ts';
import { engineWith, raise } from './hooks.ts';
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
let personMoved = false;
let scroll = 0;
let lines: string[] = [];
let rects = new Map<string, Rect>();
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
// The nearest control on the next row that has one, up or down.
export const controlAcross = (by: 1 | -1) => {
  const from = rects.get(ringedControl()?.props.key ?? '');
  const away = (rect: Rect) => (from ? [(rect.row - from.row) * by, Math.abs(rect.column - from.column)] : [0, 0]);
  const [nearest] = order
    .flatMap(control => {
      const rect = rects.get(control.props.key);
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
  ({ lines, rects } = drawTree(tree, room().columns, { ringed: focused ? order[ring]?.props.key : undefined, fieldOf: fieldIn }));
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
  const rect = rects.get(order[ring]?.props.key ?? '');
  if (rect) {
    scroll = clamped(Math.max(rect.row + rect.height - room().rows, Math.min(scroll, rect.row)));
  }
};

const ringOn = (key: string) => {
  const at = order.findIndex(({ props }) => props.key === key);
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

const moveRing = (key: string, origin: Origin) =>
  raise<{ deny?: string }>('ui.focus', { component: 'Pane', requestId: id, plugin: 'tf', element: key, origin }, e => ringOn(String(e.element)));

export const focusByPerson = async (control: Control | undefined) => {
  if (control) {
    personMoved = true;
    await moveRing(control.props.key, { kind: 'person' });
  }
};

const isDrawn = (key: string) => order.some(({ props }) => props.key === key);

const onceDrawn = async (key: string) => {
  const until = Date.now() + FOCUS_WAIT_MS;
  while (!isDrawn(key) && Date.now() < until) {
    await new Promise(resolve => {
      setTimeout(resolve, 5);
    });
  }
  return isDrawn(key);
};

// The mod's own move. It waits a while for an element not drawn yet, and loses to a move made meanwhile.
export const focusByMod = async (key: string) => {
  const moves = ringMoves;
  if (!focused) {
    return { deny: 'the pane does not have the keys' };
  }
  if (!(await onceDrawn(key))) {
    return { deny: `no element "${key}"` };
  }
  return ringMoves === moves ? moveRing(key, MOD) : { deny: 'another move came first' };
};

export const giveKeys = () => {
  focused = false;
  invalidate();
  paintPane();
};

// The keys go to the element that asks for them, unless the person has moved the ring before.
export const takeKeys = async () => {
  if (focused || !placed) {
    return;
  }
  await rendering;
  focused = true;
  invalidate();
  paintPane();
  const first = order.find(({ props }) => props.autoFocus);
  if (first && !personMoved) {
    await moveRing(first.props.key, MOD);
  }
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
    await takeKeys();
  }
  return { isPlaced: true };
};

export const pressControl = (control: Control) => {
  const { type, props } = control;
  return byPerson(() => (type === 'Button' ? props.onPress?.({ element: props.key }) : props.onSubmit?.(fieldIn(control).text)));
};

// The control drawn at a cell of the pane's body. One drawn later is on top.
export const controlAt = (row: number, column: number) =>
  order.findLast(({ props }) => {
    const rect = rects.get(props.key);
    return rect && row + scroll >= rect.row && row + scroll < rect.row + rect.height && column >= rect.column && column < rect.column + rect.width;
  });
