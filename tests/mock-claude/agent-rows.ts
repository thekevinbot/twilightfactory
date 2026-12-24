import { raise } from './hooks.ts';
import { invalidate } from './pane.ts';
import { repaint } from './repaint.ts';
import { columns } from './size.ts';

// The list of agents under the prompt, which each agent at work has a row in.

interface Listed {
  id: string;
  type: string;
}

const EACH_MS = 1000;
// The bullet and the two cells either side of the list.
const MARGIN = 6;

let listed: () => Listed[] = () => [];
let drawn: { id: string; body: string }[] = [];
let ticking: NodeJS.Timeout | undefined;

export const agentsFrom = (list: () => Listed[]) => {
  listed = list;
};

export const agentRowCount = () => drawn.length;

const bodyOf = (agent: Listed, rowIds: string[]) => {
  const props = { ...agent, rowIds, columns: columns - MARGIN, isHidden: false };
  const e = { surface: 'terminal', component: 'AgentRow', requestId: agent.id, props };
  return raise<string>('ui.render', e, ({ props: last }) => (last as { body?: string }).body ?? agent.type);
};

// Draws the rows anew, and again each second while there are any, as they show how long each agent has worked.
export const drawAgentRows = async () => {
  const list = listed();
  const rowIds = list.map(({ id }) => id);
  const next = await Promise.all(list.map(async agent => ({ id: agent.id, body: await bodyOf(agent, rowIds) })));
  const resized = next.length !== drawn.length;
  drawn = next;
  if (resized) {
    invalidate();
  }
  repaint();
  clearTimeout(ticking);
  ticking = next.length > 0 ? setTimeout(() => void drawAgentRows(), EACH_MS) : undefined;
};

export const agentRowLines = (viewedId: string | undefined) => {
  const row = (id: string | undefined, body: string) => `  ${id === viewedId ? '●' : '◯'} ${body}`;
  return drawn.length === 0 ? [] : ['', row(undefined, 'main'), ...drawn.map(({ id, body }) => row(id, body))];
};
