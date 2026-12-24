// What the mock writes to the terminal beside text.
const CSI = '\u001B[';

export const FULLSCREEN = `${CSI}?1049h${CSI}?25l`;
export const LEAVE_FULLSCREEN = `${CSI}?1049l${CSI}?25h`;
export const RESET = `${CSI}0m`;
export const CLEAR_LINE = `${RESET}${CSI}K`;

export const at = (row: number, column: number) => `${CSI}${row + 1};${column + 1}H`;

// Text drawn as if it took two cells, whatever the terminal takes it to be.
export const inTwoCells = (text: string) => `\u001B7${text}\u001B8${CSI}2C`;

export const colored = (text: string, hex: string) => {
  const [r, g, b] = [1, 3, 5].map(from => Number.parseInt(hex.slice(from, from + 2), 16));
  return `${CSI}38;2;${r};${g};${b}m${text}${CSI}39m`;
};
