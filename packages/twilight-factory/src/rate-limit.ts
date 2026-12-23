import { isRateLimit, type RateLimitError } from 'twilight-gh';

export const PAUSED = '⏸ GitHub rate limit';

export const pausedLine = ({ reset }: Pick<RateLimitError, 'reset'>) => `${PAUSED} · resets ${reset.toTimeString().slice(0, 5)}`;

// The pause shows once in the status, so the calls it refuses don't each warn.
export const unlessRateLimit = (handle: (error: unknown) => void) => (error: unknown) => {
  if (!isRateLimit(error)) {
    handle(error);
  }
};
