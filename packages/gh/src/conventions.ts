export const RED_LABEL = 'red';
export const ICEBOX_LABEL = 'icebox';
export const STUCK_AFTER_MS = 10 * 60_000;

// Since when GitHub has blocked it with auto-merge on and its required checks passing; unset when it isn't (#1274).
export const isStuck = ({ blockedSince: since }: { blockedSince?: string }, now = Date.now()) =>
  since !== undefined && now - Date.parse(since) >= STUCK_AFTER_MS;

// `train` and every other train by kind (#2580); `train-fix-<N>` is the old name of the others.
export const isTrainBranch = (branch: string) => /^(?:train|train-\d+|split-\d+-(?:\d+-)?[ab]+|fork-\d+|culprit-\d+|train-fix-\d+)$/.test(branch);
