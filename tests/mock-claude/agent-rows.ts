import { raise } from './hooks.ts';
import { invalidate } from './pane.ts';
import { repaint } from './repaint.ts';
import { columns } from './size.ts';

// The list of agents under the prompt, which each agent at work has a row in. One that another agent started has its row
// under that agent's, and only while that agent's chat is on the screen.

interface Listed {
  id: string;
  parentId: string | undefined;
  type: string;
  label: string;
  startTime: number;
  tokenCount: number;
}

interface Row {
  id: string;
  parentId: string | undefined;
  body: string;
}

const EACH_MS = 1000;
// The bullet and the two cells either side of the list.
const MARGIN = 6;

const WIDTH = columns - MARGIN;
// What joins an agent's row to the one it is under.
const CONNECTOR = '└ ';

let listed: () => Listed[] = () => [];
let viewedId: string | undefined;
let drawn: Row[] = [];
let height = 0;
let ticking: NodeJS.Timeout | undefined;

export const agentsFrom = (list: () => Listed[]) => {
  listed = list;
};

const shown = () => {
  const under = drawn.filter(({ parentId }) => parentId !== undefined && parentId === viewedId);
  const top = drawn.filter(({ parentId }) => parentId === undefined);
  return top.toSpliced(top.findIndex(({ id }) => id === viewedId) + 1, 0, ...under);
};

export const agentRowCount = () => shown().length;

// Claude Code's own row, for an agent the mod has nothing to say of.
const ownBody = ({ type, label, startTime, tokenCount }: Listed) => {
  const left = `${type}  ${label}`;
  const right = `${Math.floor((Date.now() - startTime) / EACH_MS)}s · ↓ ${tokenCount} tokens`;
  return left + right.padStart(WIDTH - left.length);
};

const bodyOf = (agent: Listed, rowIds: string[]) => {
  const props = { ...agent, rowIds, columns: WIDTH, isHidden: false };
  const e = { surface: 'terminal', component: 'AgentRow', requestId: agent.id, props };
  return raise<string>('ui.render', e, ({ props: last }) => (last as { body?: string }).body ?? ownBody(agent));
};

// The pane gives up a row for each agent's.
const fitPane = () => {
  const count = agentRowCount();
  if (count !== height) {
    height = count;
    invalidate();
  }
};

// Draws the rows anew, and again each second while there are any, as they show how long each agent has worked.
export const drawAgentRows = async () => {
  const list = listed();
  const rowIds = list.map(({ id }) => id);
  drawn = await Promise.all(list.map(async agent => ({ id: agent.id, parentId: agent.parentId, body: await bodyOf(agent, rowIds) })));
  fitPane();
  repaint();
  clearTimeout(ticking);
  ticking = drawn.length > 0 ? setTimeout(() => void drawAgentRows(), EACH_MS) : undefined;
};

export const viewRow = (id: string) => {
  viewedId = id;
  fitPane();
  repaint();
};

const line = ({ id, parentId, body }: Partial<Row>) => {
  const mark = id === viewedId ? '●' : '◯';
  if (parentId === undefined) {
    return `  ${mark} ${body}`;
  }
  const room = WIDTH - CONNECTOR.length;
  const fits = body && body.length > room ? `${body.slice(0, room - 1)}…` : body;
  return `  ${CONNECTOR}${mark} ${fits}`;
};

export const agentRowLines = () => {
  const rows = shown();
  return rows.length === 0 ? [] : ['', line({ body: 'main' }), ...rows.map(line)];
};
