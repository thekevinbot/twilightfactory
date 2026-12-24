import { repaint } from './repaint.ts';

// One thing in the chat: its first line follows the mark, and the rest are indented under it.
export interface Entry {
  mark: string;
  text: string;
  // A command's answer sits right under the command.
  under?: boolean;
}

// The session's own chat. An agent has one of its own.
export const chatEntries: Entry[] = [];

export const addTo = (entries: Entry[], entry: Entry) => {
  entries.push(entry);
  repaint();
};

export const add = (entry: Entry) => addTo(chatEntries, entry);

export const clearLog = () => {
  chatEntries.length = 0;
  repaint();
};

// A line of the mod's in the chat, under its name.
export const logLine = (text: string) => add({ mark: '● ', text: `tf: ${text}` });
