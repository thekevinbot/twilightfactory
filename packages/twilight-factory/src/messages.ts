export const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

// Sends each line once in a row, as a repeated one adds nothing.
export const changesOnly = (send: (line: string) => void) => {
  let last: string | undefined;
  return (line: string) => {
    if (line !== last) {
      send(line);
    }
    last = line;
  };
};
