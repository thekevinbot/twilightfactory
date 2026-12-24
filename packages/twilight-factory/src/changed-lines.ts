// The mod that started the loop reads the pane again on each of these lines. A later session's mod doesn't get the loop's
// output, so it asks the socket for the next one (#3396).
let said = 0;
const waiting = new Set<() => void>();

export const sayChanged = (line: string) => {
  process.stdout.write(`${line}\n`);
  said += 1;
  for (const wake of waiting) {
    wake();
  }
  waiting.clear();
};

// How many were said, once that is no longer `seen`.
export const nextChange = async (seen: number) => {
  if (said === seen) {
    await new Promise<void>(resolve => {
      waiting.add(resolve);
    });
  }
  return { count: said };
};
