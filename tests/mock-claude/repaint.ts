// The screen is painted once for everything that changed in a turn of the event loop.
let paint: (() => void) | undefined;
let due = false;

export const paintWith = (painter: () => void) => {
  paint = painter;
};

export const repaint = () => {
  if (due) {
    return;
  }
  due = true;
  setImmediate(() => {
    due = false;
    paint?.();
  });
};
