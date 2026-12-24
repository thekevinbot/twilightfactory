import { AsyncLocalStorage } from 'node:async_hooks';

interface Sent {
  method?: string;
  url?: string;
  query?: unknown;
}

const isWrite = ({ method, url, query }: Sent) =>
  url === '/graphql' ? typeof query === 'string' && /^\s*mutation\b/.test(query) : method !== 'GET' && method !== 'HEAD';

interface Job {
  priority: number;
  start: () => void;
}

// A queue that runs up to `concurrency` jobs, starts them at least `minTime` apart, and takes a lower priority first.
// An idle line starts a job at once, with no timer.
export class Line {
  minTime: number;
  private readonly concurrency: number;
  private running = 0;
  private lastStart = Number.NEGATIVE_INFINITY;
  private readonly waiting: Job[] = [];
  private timer: NodeJS.Timeout | undefined;

  constructor({ concurrency = 1, minTime = 0 } = {}) {
    this.concurrency = concurrency;
    this.minTime = minTime;
  }

  // Past `expiration`, the caller gets an error and the slot frees, though the task itself runs on.
  schedule<T>(priority: number, task: () => Promise<T>, expiration?: number): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const start = () => {
        let done = false;
        const finish = () => {
          if (!done) {
            done = true;
            this.running -= 1;
            this.next();
          }
        };
        const expired =
          expiration === undefined
            ? undefined
            : setTimeout(() => {
                finish();
                reject(new Error(`This job timed out after ${expiration} ms.`));
              }, expiration);
        (async () => task())()
          .then(resolve, reject)
          .finally(() => {
            clearTimeout(expired);
            finish();
          });
      };
      const behind = this.waiting.findIndex(job => job.priority > priority);
      this.waiting.splice(behind === -1 ? this.waiting.length : behind, 0, { priority, start });
      this.next();
    });
  }

  private next() {
    while (this.waiting.length > 0 && this.running < this.concurrency) {
      const wait = this.lastStart + this.minTime - Date.now();
      if (wait > 0) {
        this.timer ??= setTimeout(() => {
          this.timer = undefined;
          this.next();
        }, wait);
        return;
      }
      const job = this.waiting.shift() as Job;
      this.running += 1;
      this.lastStart = Date.now();
      job.start();
    }
  }
}

const lines = new Map<string, Line>();

// Specs set this lower: a spec's writes and queries go to a local proxy, and a second between each was most of its time (#2748).
const spacingMs = () => Number(process.env.TF_GITHUB_LINE_MS) || 1000;

const line = (key: string, minTime = spacingMs()) => {
  const existing = lines.get(key);
  if (existing) {
    return existing;
  }
  const created = new Line({ minTime });
  lines.set(key, created);
  return created;
};

// GitHub asks that writes which notify people, such as opening a pull request, go 3s apart. Under the spec knob they
// follow it instead.
const notifying = new RegExp(
  `^(?:${[
    '/orgs/{}/invitations(?:/{})?',
    '/orgs/{}/teams/{}/discussions(?:/{}/comments)?',
    '/repos/{}/{}/collaborators/{}',
    '/repos/{}/{}/commits/{}/comments',
    '/repos/{}/{}/issues(?:/{}/(?:comments|sub_issue|sub_issues/priority))?',
    '/repos/{}/{}/pulls(?:/{}/(?:comments(?:/{}/replies)?|merge|requested_reviewers|reviews))?',
    '/repos/{}/{}/releases',
    '/teams/{}/discussions(?:/{}/comments)?',
  ]
    .join('|')
    .replaceAll('{}', '[^/]+')})$`,
  'i',
);

export const notificationTurn = (pool: string, sent: Sent): Promise<void> | undefined => {
  if (!isWrite(sent) || sent.url === '/graphql' || !notifying.test(sent.url ?? '')) {
    return;
  }
  return line(`${pool} notifications`, process.env.TF_GITHUB_LINE_MS ? spacingMs() : 3000).schedule(5, async () => undefined);
};

// GitHub asks for no more than a few requests at once from one token.
const slots = new Map<string, Line>();

export const slotsOf = (pool: string) => {
  const existing = slots.get(pool);
  if (existing) {
    return existing;
  }
  const created = new Line({ concurrency: 10 });
  slots.set(pool, created);
  return created;
};

// A secondary limit's answer says how long to wait; a call retries once after it.
export const secondaryWait = (error: unknown): number | undefined => {
  const { status, message, response } = error as { status?: number; message?: string; response?: { headers?: Record<string, string | number | undefined> } };
  if ((status !== 403 && status !== 429) || !/\bsecondary rate\b/i.test(String(message))) {
    return;
  }
  return (Number(response?.headers?.['retry-after']) || 60) * 1000;
};

// GitHub sometimes stalls an answer, and undici waits five minutes for it. A line holds no slot that long: every write
// in the process waited behind one, so finished agents' pull requests opened minutes late (#1842).
export const stallMs = () => Number(process.env.TF_GITHUB_STALL_MS) || 30_000;

// A read someone waits on (`paced: false`) skips that line. A background client's queries keep a line of their own,
// so the loop's sweep over every worktree doesn't hold up an agent's PR by half a minute (#1324).
export const lineOf = (pool: string, paced: boolean, background: boolean, sent: Sent) => {
  if (isWrite(sent)) {
    return `${pool} writes`;
  }
  if (sent.url !== '/graphql' || !paced) {
    return;
  }
  return background ? `${pool} background queries` : `${pool} queries`;
};

// A request made from inside a line's slot, such as the app auth minting its installation token for a write, would
// wait on that slot forever (#1570). It goes out in the slot it is already in.
const inLines = new AsyncLocalStorage<ReadonlySet<string>>();

export const inLine = <T>(key: string | undefined, send: () => Promise<T>, priority = 5): Promise<T> => {
  const held = inLines.getStore() ?? new Set<string>();
  if (key === undefined || held.has(key)) {
    return send();
  }
  return line(key).schedule(priority, () => inLines.run(new Set([...held, key]), send), stallMs());
};
