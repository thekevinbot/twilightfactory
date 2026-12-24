import { isRateLimit, type RateLimitError } from 'twilight-gh';

export const PAUSED = '⏸ GitHub rate limit';

const clock = (time: Date) => time.toTimeString().slice(0, 5);

export const pausedLine = ({ reset }: Pick<RateLimitError, 'reset'>) => `${PAUSED} · resets ${clock(reset)}`;

export const failingLine = (since: Date) => `⚠ can't read GitHub since ${clock(since)}`;

// The pause shows once in the status, so the calls it refuses don't each warn.
export const unlessRateLimit = (handle: (error: unknown) => void) => (error: unknown) => {
  if (!isRateLimit(error)) {
    handle(error);
  }
};
