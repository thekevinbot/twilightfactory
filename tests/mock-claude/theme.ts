// Claude Code's dark theme, by the names the mod uses.
const COLORS: Record<string, string> = {
  error: '#ff6b80',
  warning: '#ffc107',
  success: '#4eba65',
  suggestion: '#b1b9f9',
  diffAdded: '#225c2b',
  diffRemoved: '#7a2936',
};

export const DIM = '#999999';
export const ACCENT = '#b1b9f9';

export const colorOf = (name: unknown) => {
  if (name === undefined) {
    return;
  }
  // One that starts with # is Ink's to read, as in Claude Code: it draws a malformed one black.
  const color = String(name).startsWith('#') ? String(name) : COLORS[String(name)];
  if (color === undefined) {
    throw new Error(`the mock's theme has no color "${String(name)}"`);
  }
  return color;
};
