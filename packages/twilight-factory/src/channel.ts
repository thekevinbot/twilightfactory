// One machine input, fed by pushes.
export const channel = <T>() => {
  const queued: T[] = [];
  let waiting: ((result: IteratorResult<T, undefined>) => void) | undefined;
  let ended = false;
  const done = { value: undefined, done: true } as const;
  const end = () => {
    ended = true;
    waiting?.(done);
    waiting = undefined;
  };
  const values: AsyncIterableIterator<T> = {
    [Symbol.asyncIterator]: () => values,
    next: () => {
      if (queued.length > 0) {
        return Promise.resolve({ value: queued.shift() as T, done: false });
      }
      if (ended) {
        return Promise.resolve(done);
      }
      return new Promise(resolve => {
        waiting = resolve;
      });
    },
    return: () => {
      end();
      return Promise.resolve(done);
    },
  };
  const push = (value: T) => {
    if (!waiting) {
      queued.push(value);
      return;
    }
    const resolve = waiting;
    waiting = undefined;
    resolve({ value, done: false });
  };
  return { values, push, end };
};
