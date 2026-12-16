// Every listener hears each machine's run end, so `/api/machines` reads the system tab's view again (#2536, #2701).
const ranListeners = new Set<() => void>();

export const onRan = (listener: () => void) => {
  ranListeners.add(listener);
  return () => {
    ranListeners.delete(listener);
  };
};

// A read the system tab shows changed with no machine run, such as the trains' finished runs (#2817).
export const ran = () => {
  for (const listener of ranListeners) {
    listener();
  }
};

// Machine runs under way, so the loop can tell when it is quiet (#3681).
let runsUnderWay = 0;

export const runStarted = () => {
  runsUnderWay += 1;
};

export const runEnded = () => {
  runsUnderWay -= 1;
  ran();
};

export const machineRunning = () => runsUnderWay > 0;
