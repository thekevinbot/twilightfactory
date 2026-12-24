import { CLEAR_LINE, RESET, at, colored, inTwoCells } from './ansi.ts';
import { agentRowCount, agentRowLines } from './agent-rows.ts';
import { viewed } from './agents.ts';
import { chatRows } from './chat.ts';
import { bottomRows, boxTop, divider, docked } from './layout.ts';
import { paneLines } from './pane.ts';
import { promptText } from './prompt.ts';
import { isAsking, questionRows } from './question.ts';
import { columns, rows } from './size.ts';
import { DIM } from './theme.ts';
import { barRow, toastRows } from './toast.ts';

const cut = (text: string) => (text.length > columns ? `${text.slice(0, columns - 1)}…` : text);

const footer = () => {
  const hints = ['⏸ manual mode on', viewed() ? 'esc to stop' : '? for shortcuts', '← for agents', ...(agentRowCount() > 0 ? ['↓ to manage'] : [])];
  return cut(`  ${hints.join(' · ')}`);
};

// The prompt's rows across the whole screen, or the open question's across the chat.
const bottom = (): string[] => {
  if (isAsking()) {
    return questionRows(docked ? divider : columns);
  }
  const agent = viewed();
  const rule = '─'.repeat(columns);
  const named = agent ? ` ${agent.description} ─` : '';
  const placeholder = agent ? colored(`Message @${agent.type}…`, DIM) : '';
  return [rule.slice(named.length) + named, cut(`❯\u00A0${promptText()}`) + (promptText() ? '' : placeholder), rule, footer(), ...agentRowLines(agent?.id)];
};

// The rows the pane can't have. A docked one stands beside a question, which is only as wide as the chat.
export const takenRows = () => (isAsking() && docked ? 0 : Math.max(bottomRows(agentRowCount()), questionRows(columns).length));

const dockedPane = (lines: string[], height: number) =>
  Array.from({ length: height }, (_, row) => {
    const title = `${at(row, columns - 2)}✕`;
    return `${at(row, divider)}│${row === 0 ? title : (lines[row - 1] ?? '')}`;
  });

const inlinePane = (lines: string[], top: number) => {
  const edge = '─'.repeat(columns - 2);
  const body = lines.map((line, i) => `│ ${line}${RESET}${at(top + 1 + i, columns - 1)}│`);
  return [`╭${edge.slice(3)}─✕─╮`, ...body, `╰${edge}╯`];
};

// A terminal can draw one of these a cell narrower than Ink takes it to be, which would shift the rest of its row.
const TWO_CELLS = /\p{Extended_Pictographic}\uFE0F/gu;

const composed = () => {
  const lines = paneLines();
  const under = bottom();
  const top = rows - under.length;
  const inlineAt = lines && !docked ? boxTop(takenRows(), lines.length) : undefined;
  const width = docked && lines ? divider : columns;
  const screen = Array.from({ length: rows }, () => '');
  const put = (from: number, block: string[]) => screen.splice(from, block.length, ...block);
  const putOver = (block: string[]) =>
    put(
      0,
      block.slice(0, rows).map((line, row) => `${screen[row]}${RESET}${line}`),
    );
  put(0, chatRows(width, inlineAt ?? top));
  putOver(toastRows(width).map(({ row, column }, i) => at(i, column) + row));
  put(top - 1, barRow(width));
  put(top, under);
  if (lines && inlineAt !== undefined) {
    put(inlineAt, inlinePane(lines, inlineAt));
  } else if (lines) {
    putOver(dockedPane(lines, isAsking() ? rows : top));
  }
  return screen;
};

let painted: string[] = [];

export const paint = () => {
  const next = composed();
  const changed = next.map((line, row) => (line === painted[row] ? '' : at(row, 0) + CLEAR_LINE + line.replace(TWO_CELLS, inTwoCells)));
  painted = next;
  process.stdout.write(changed.join(''));
};
