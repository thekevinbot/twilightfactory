// Whether a request to GitHub is in flight in the process. A caller hears each end, so it can tell when all is quiet (#3681).
let inFlight = 0;
const listeners = new Set<() => void>();

const ended = () => {
  for (const listener of listeners) {
    listener();
  }
};

export const sending = async <T>(send: () => T | Promise<T>): Promise<T> => {
  inFlight += 1;
  try {
    return await send();
  } finally {
    inFlight -= 1;
    ended();
  }
};

export const readingGitHub = () => inFlight > 0;

export const onReadEnd = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
