import type { Api } from './api.js';

const DAY_MS = 86_400_000;

interface Listed {
  number: number;
  updated_at: string;
}

// The issues and pull requests to read: those GitHub lists as changed and those asked for.
export const changes = (github: Api, at: string, historyDays: number) => {
  const pending = new Set<number>();
  const add = (numbers: number[]) => {
    for (const number of numbers) {
      pending.add(number);
    }
  };

  // Added at once: if a read after this one fails, GitHub won't list them as changed again.
  const list = async (path: string) => {
    const { changed, data } = await github.pages<Listed>(path);
    const found = changed ? data : [];
    add(found.map(({ number }) => number));
    return found.map(item => item.updated_at);
  };

  return {
    add,
    // Lists what changed since `cursor`, and answers when the newest of it did.
    list: async (cursor: string | undefined) => {
      const since = cursor ?? new Date(Date.now() - historyDays * DAY_MS).toISOString();
      const paths = [`${at}/issues?state=all&sort=updated&direction=desc&per_page=100&since=${encodeURIComponent(since)}`];
      if (!cursor) {
        paths.push(`${at}/issues?state=open&per_page=100`);
      }
      return (await Promise.all(paths.map(list))).flat().sort().at(-1);
    },
    // Those a failed read leaves wait for the next.
    take: async (read: (numbers: number[]) => Promise<void>) => {
      const numbers = [...pending];
      pending.clear();
      try {
        await read(numbers);
      } catch (error) {
        add(numbers);
        throw error;
      }
    },
  };
};
