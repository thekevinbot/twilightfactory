const FIRST_MS = 250;

// A process up this long has started well, and no wait is longer.
export const STEADY_MS = 5000;

// How long to wait before each try in a row: most failures are over in a moment, and one that lasts must not start node
// over and over.
export const backoff = () => {
  let ms = FIRST_MS;
  return {
    next: () => {
      const now = ms;
      ms = Math.min(ms * 2, STEADY_MS);
      return now;
    },
    worked: () => {
      ms = FIRST_MS;
    },
  };
};
