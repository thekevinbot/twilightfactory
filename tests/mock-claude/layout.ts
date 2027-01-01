import { columns, rows } from './size.ts';

// Where Claude Code 2.1 puts the pane and the prompt, measured on it at eight sizes.

// A pane opens beside the chat from here, and under it below.
const DOCK_FROM = 110;
// One nobody asked for waits for this much, unless it was asked for before.
const UNASKED_FROM = 144;
const CHAT_LEAST = 70;
const PANE_MOST = 90;

export const docked = columns >= DOCK_FROM;

export const seats = (asked: boolean, askedBefore: boolean) => asked || columns >= (askedBefore ? DOCK_FROM : UNASKED_FROM);

const paneWidth = Math.min(Math.floor(columns * 0.45), PANE_MOST, columns - CHAT_LEAST);

// The column of the line between the chat and a docked pane.
export const divider = columns - paneWidth;

// The rule over the prompt, the prompt, the rule under it and the footer, and with agents a blank row, main and a row each.
export const bottomRows = (agents: number) => 4 + (agents > 0 ? 2 + agents : 0);

export interface Room {
  columns: number;
  rows: number;
}

// The most the pane's body may take, over a bottom of `bottom` rows. An inline one takes a third of the screen, its box
// included, or the rows the mod asks for when those are fewer.
export const bodyRoom = (bottom: number, asked: number): Room =>
  docked ? { columns: paneWidth - 1, rows: rows - bottom - 2 } : { columns: columns - 4, rows: Math.min(Math.floor(rows / 3) - 2, asked) };

// The screen row of an inline pane's top border: a blank row parts its box from the prompt.
export const boxTop = (bottom: number, bodyRows: number) => rows - bottom - 1 - (bodyRows + 2);

export const bodyAt = (bottom: number, bodyRows: number) => (docked ? { row: 1, column: divider + 1 } : { row: boxTop(bottom, bodyRows) + 1, column: 2 });
