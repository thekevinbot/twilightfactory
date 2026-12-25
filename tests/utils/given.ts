import { beforeEach } from 'vitest';

// What `make` makes before each test. It runs in a hook, as a slow runner can need most of a test's second for a
// checkout's commits, and the second is for what tf does.
export const given = <T>(make: () => Promise<T>) => {
  let made: { value: T } | undefined;
  beforeEach(async () => {
    made = { value: await make() };
  }, 60_000);
  return () => {
    if (!made) {
      throw new Error('read before its hook made it');
    }
    return made.value;
  };
};
