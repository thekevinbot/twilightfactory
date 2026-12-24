import { viewed } from './agents.ts';
import { type Entry, chatEntries } from './chat-log.ts';
import { session } from './session.ts';
import { drawMarked } from './to-ink.ts';

const banner = () => ['', ' ▐▛███▛█   Claude Code v0 (a mock)', '▝▜██████▀  Haiku 4.5 · API Usage Billing', ` ▝▝   ▝▝   ${session().cwd}`, ''];

// Claude Code wraps the chat this far short of its edge.
const RIGHT_MARGIN = 8;

// An entry never changes once it is said, but its width does as the pane opens beside it.
const drawn = new WeakMap<Entry, { columns: number; rows: string[] }>();

const rowsOf = (entry: Entry, columns: number) => {
  const last = drawn.get(entry);
  if (last?.columns === columns) {
    return last.rows;
  }
  const rows = drawMarked(entry.mark, entry.text, columns - RIGHT_MARGIN);
  if (!entry.under) {
    rows.unshift('');
  }
  drawn.set(entry, { columns, rows });
  return rows;
};

// The chat's rows from the top of the screen, and its newest once they don't fit.
export const chatRows = (columns: number, height: number) => {
  const agent = viewed();
  const said = (agent?.conversation.entries ?? chatEntries).flatMap(entry => rowsOf(entry, columns));
  const all = [...(agent ? said.slice(1) : banner().concat(said)), ''];
  return all.length > height ? all.slice(-height) : all;
};
