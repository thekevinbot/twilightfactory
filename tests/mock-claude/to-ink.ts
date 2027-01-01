import { Box, type DOMElement, Text, renderToString } from 'ink';
import { Fragment, createElement } from 'react';
import type { ReactNode } from 'react';
import { type Child, type Control, type Element, controls } from './elements.ts';
import type { Field } from './field.ts';
import { ACCENT, DIM, colorOf } from './theme.ts';

export interface Rect {
  row: number;
  column: number;
  width: number;
  height: number;
}

interface Drawing {
  // The control the ring is on, while the pane has the keys. Two may share a key, and only one has the ring.
  ringed: Control | undefined;
  fieldOf: (control: Control) => Field;
  place: (control: Control, element: DOMElement) => void;
}

const rectOf = (element: DOMElement): Rect => {
  let [row, column] = [0, 0];
  for (let at: DOMElement | undefined = element; at?.yogaNode; at = at.parentNode) {
    row += at.yogaNode.getComputedTop();
    column += at.yogaNode.getComputedLeft();
  }
  return { row, column, width: element.yogaNode?.getComputedWidth() ?? 0, height: element.yogaNode?.getComputedHeight() ?? 0 };
};

const plainMarkdown = (text: string) =>
  text
    .trimEnd()
    .replace(/^#+ /gm, '')
    .replace(/\*\*(?<bold>.+?)\*\*/g, '$<bold>')
    .replace(/(?<!\w)_(?<italic>.+?)_(?!\w)/g, '$<italic>')
    .replace(/`(?<code>[^`]+)`/g, '$<code>');

// Ink refuses a string outside a Text.
const inText = (child: Child, drawing: Drawing, inverse: boolean, at: number) =>
  typeof child === 'object' ? draw(child, drawing, inverse, at) : createElement(Text, { key: at, inverse }, String(child));

const drawText = ({ props, children }: Element, drawing: Drawing, inverse: boolean) => {
  const { color, dimColor, ...rest } = props;
  // Claude Code draws dim text in its theme's grey, not with the terminal's dim.
  const drawn = colorOf(color) ?? (dimColor ? DIM : undefined);
  return createElement(
    Text,
    { ...rest, ...(drawn ? { color: drawn } : {}), inverse: Boolean(props.inverse) || inverse },
    ...children.map((child, at) => (typeof child === 'object' ? draw(child, drawing, inverse, at) : String(child))),
  );
};

const placing =
  (control: Control, { place }: Drawing) =>
  (element: DOMElement | null) => {
    if (element) {
      place(control, element);
    }
  };

const drawButton = (button: Control, drawing: Drawing) => {
  const { key, plain, hotkey, dimColor } = button.props;
  if (!plain) {
    throw new Error(`the mock draws only plain buttons, not "${key}"`);
  }
  const ringed = drawing.ringed === button;
  return createElement(
    Box,
    { ref: placing(button, drawing), flexShrink: 0 },
    hotkey ? createElement(Text, { key: 'hotkey', inverse: ringed }, createElement(Text, { color: ACCENT }, hotkey), ': ') : null,
    ...button.children.map((child, at) =>
      typeof child === 'object'
        ? draw(child, drawing, ringed, at)
        : createElement(Text, { key: at, inverse: ringed, ...(dimColor && !ringed ? { color: DIM } : {}) }, String(child)),
    ),
  );
};

const drawInput = (input: Control, drawing: Drawing) => {
  const { label, placeholder = '', submitLabel = 'submit' } = input.props;
  const ringed = drawing.ringed === input;
  const { text, cursor } = drawing.fieldOf(input);
  const parts = ringed
    ? [text.slice(0, cursor), createElement(Text, { key: 'cursor', inverse: true }, text[cursor] ?? ' '), text.slice(cursor + 1)]
    : [text || createElement(Text, { key: 'placeholder', color: DIM }, placeholder)];
  return createElement(
    Box,
    { ref: placing(input, drawing) },
    createElement(
      Text,
      { wrap: 'truncate-end' },
      label === undefined ? '' : `${label}: `,
      ...parts,
      ringed ? createElement(Text, { key: 'go', color: DIM }, ` ⏎ ${submitLabel}`) : '',
    ),
  );
};

const draw = (element: Element, drawing: Drawing, inverse: boolean, at: number): ReactNode => {
  const { type, props, children } = element;
  const key = String(props.key ?? at);
  const inner = () => children.map((child, i) => inText(child, drawing, inverse, i));
  switch (type) {
    case 'Fragment':
      return createElement(Fragment, { key }, ...inner());
    case 'Box':
      return createElement(Box, { ...props, key }, ...inner());
    case 'Text':
      return createElement(Fragment, { key }, drawText(element, drawing, inverse));
    case 'Button':
      return createElement(Fragment, { key }, drawButton(element as Control, drawing));
    case 'Input':
      return createElement(Fragment, { key }, drawInput(element as Control, drawing));
    case 'Markdown':
      return createElement(Text, { key }, plainMarkdown(String(props.text)));
    default:
      throw new Error(`the mock draws no <${type}>`);
  }
};

// The tree's lines at its full height, over at least `rows`, and where each of its controls is on them, in the controls' order.
export const drawTree = (tree: Child, { columns, rows }: { columns: number; rows: number }, drawing: Omit<Drawing, 'place'>) => {
  const placed = new Map<Control, Rect>();
  // Ink has laid the tree out by the time it hands over an element.
  const place = (control: Control, element: DOMElement) => placed.set(control, rectOf(element));
  // In a box of its own: a tree that grows doesn't fill the pane, but what it places under its last row shows there.
  const body = createElement(Box, { key: 'body', flexDirection: 'column', width: columns }, inText(tree, { ...drawing, place }, false, 0));
  const lines = renderToString(createElement(Box, { flexDirection: 'column', minHeight: rows }, body), { columns }).split('\n');
  return { lines, rects: controls(tree).map(control => placed.get(control)) };
};

// Rows of text in a box no wider than they need.
export const drawBoxed = (rows: string[], columns: number) =>
  renderToString(
    createElement(
      Box,
      { alignSelf: 'flex-start', flexDirection: 'column', borderStyle: 'round', paddingX: 1, maxWidth: columns },
      ...rows.map(row => createElement(Text, { key: row }, row)),
    ),
    { columns },
  ).split('\n');

// Text wrapped to `columns`, with `mark` before its first line and the rest indented under it.
export const drawMarked = (mark: string, text: string, columns: number) =>
  renderToString(
    createElement(
      Box,
      null,
      createElement(Box, { key: 'mark', flexShrink: 0 }, createElement(Text, null, mark)),
      createElement(Box, { key: 'text', flexShrink: 1 }, createElement(Text, null, text)),
    ),
    { columns },
  ).split('\n');
