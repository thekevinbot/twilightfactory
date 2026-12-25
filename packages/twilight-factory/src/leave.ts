const asked = new Set<Promise<unknown>>();
let leaving = false;

// Every read of a store goes through here. dirsql answers one on a thread of Node's pool, once this thread has parsed the
// files that changed. Node waits for its pool as it exits and parses nothing more, so an exit during a read hangs for good.
export const answered = <T>(read: () => Promise<T>): Promise<T> => {
  if (leaving) {
    return Promise.withResolvers<T>().promise;
  }
  const answer = read();
  asked.add(answer);
  const done = () => asked.delete(answer);
  answer.then(done, done);
  return answer;
};

export const leave = async (code: number) => {
  leaving = true;
  await Promise.allSettled(asked);
  // biome-ignore lint/nursery/noProcessExit: the loop's timers never end, so only this ends it.
  process.exit(code);
};
