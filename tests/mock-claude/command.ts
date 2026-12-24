import { add } from './chat-log.ts';
import { raise } from './hooks.ts';
import { byPerson } from './person.ts';
import { clear } from './turn.ts';

// A slash command the mod answers: its text sits under the command.
export const runCommand = async (line: string) => {
  const [command = '', ...args] = line.slice(1).split(' ');
  if (command === 'clear') {
    // It waits for the end of a turn, and what is typed next doesn't wait for it.
    void clear();
    return;
  }
  add({ mark: '❯ ', text: line });
  const answer = await byPerson(() => raise<{ text?: string } | undefined>('command.run', { command, args: args.join(' ') }, () => undefined));
  add({ mark: '  ⎿ \u00A0', text: answer?.text ? `tf: ${answer.text}` : `Unknown command: /${command}`, under: true });
};
