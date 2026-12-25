const asked = new Set<Promise<unknown>>();
let leaving = false;
export const isLeaving = () => leaving;

// Every read of a store goes through here. dirsql answers one on a thread of Node's pool, once this thread has parsed the
// files that changed. Node waits for its pool as it exits and parses nothing more, so an exit during a read hangs for good.
// The store parses nothing once tf is leaving, which ends the reads sooner, so nobody hears what they found by then.
export const answered = <T>(read: () => Promise<T>): Promise<T> => {
  const { promise, resolve, reject } = Promise.withResolvers<T>();
  if (leaving) {
    return promise;
  }
  const answer = read();
  asked.add(answer);
  const unlessLeaving =
    <V>(settle: (value: V) => void) =>
    (value: V) => {
      asked.delete(answer);
      if (!leaving) {
        settle(value);
      }
    };
  answer.then(unlessLeaving(resolve), unlessLeaving(reject));
  return promise;
};

export const leave = async (code: number) => {
  leaving = true;
  await Promise.allSettled(asked);
  // biome-ignore lint/nursery/noProcessExit: the loop's timers never end, so only this ends it.
  process.exit(code);
};
