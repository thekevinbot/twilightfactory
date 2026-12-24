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
  const color = /^#[\da-f]{6}$/i.test(String(name)) ? String(name) : COLORS[String(name)];
  if (color === undefined) {
    throw new Error(`the mock's theme has no color "${String(name)}"`);
  }
  return color;
};
