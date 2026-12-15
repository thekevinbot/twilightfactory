import { type ChildProcess, execFile, spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';

// GitHub Event Streams (preview), through the gh CLI: one subscription per open pull request, no repository-wide stream.
export const STREAM_TYPES = [
  'com.github.pull_request.state.changed.v1',
  'com.github.pull_request.head.changed.v1',
  'com.github.pull_request.merge_conflict.v1',
  'com.github.pull_request.check_suite.status.changed.v1',
  'com.github.pull_request.review.submitted.v1',
];

// A subscription lasts 24 hours; it is renewed this long before.
const RENEW_MS = 60 * 60_000;
const RETRY_MS = 15 * 60_000;
const MAX_TIMEOUT = 2 ** 31 - 1;

interface Subscription {
  id: string;
  expiresAt: string;
}

interface Listening {
  subscription?: Subscription;
  child?: ChildProcess;
  timer?: NodeJS.Timeout;
  ended: boolean;
}

export interface StreamsOptions {
  gh: string;
  repo: string;
  onEvent: (number: number, type: string) => void;
}

// Best effort: the polls catch whatever a stream misses, so its failures are dropped.
export const streams = ({ gh, repo, onEvent }: StreamsOptions) => {
  const run = async (args: string[]) => (await promisify(execFile)(gh, args)).stdout;
  const open = new Map<number, Listening>();
  const refused = new Map<number, number>();

  const end = (number: number, entry: Listening) => {
    entry.ended = true;
    clearTimeout(entry.timer);
    entry.child?.kill();
    if (open.get(number) === entry) {
      open.delete(number);
    }
  };

  const drop = (number: number) => {
    const entry = open.get(number);
    if (!entry) {
      return;
    }
    end(number, entry);
    if (entry.subscription) {
      void run(['event', 'subscription', 'delete', entry.subscription.id]).catch(() => undefined);
    }
  };

  const listen = (number: number, entry: Listening, subscription: Subscription) => {
    entry.subscription = subscription;
    const child = spawn(gh, ['event', 'listen', '--subscription', subscription.id, '--follow'], { stdio: ['ignore', 'pipe', 'ignore'] });
    entry.child = child;
    child.on('error', () => undefined);
    createInterface({ input: child.stdout }).on('line', line => {
      try {
        onEvent(number, (JSON.parse(line) as { type: string }).type);
      } catch {
        // Not an event.
      }
    });
    child.on('exit', () => {
      if (!entry.ended) {
        end(number, entry);
      }
    });
    const wait = Math.min(MAX_TIMEOUT, Math.max(0, Date.parse(subscription.expiresAt) - RENEW_MS - Date.now()));
    entry.timer = setTimeout(() => void renew(number, entry), wait);
  };

  const start = async (number: number) => {
    const entry: Listening = { ended: false };
    open.set(number, entry);
    try {
      const subscription = JSON.parse(
        await run([
          'event',
          'subscription',
          'create',
          '--resource',
          `https://github.com/${repo}/pull/${number}`,
          '--event',
          STREAM_TYPES.join(','),
          '--json',
          'id,expiresAt',
        ]),
      ) as Subscription;
      if (!entry.ended) {
        listen(number, entry, subscription);
      }
    } catch {
      refused.set(number, Date.now() + RETRY_MS);
      end(number, entry);
    }
  };

  // `subscription create` hands back the active subscription until it expires, so the old one goes first.
  const renew = async (number: number, entry: Listening) => {
    end(number, entry);
    if (entry.subscription) {
      await run(['event', 'subscription', 'delete', entry.subscription.id]).catch(() => undefined);
    }
    await start(number);
  };

  return {
    // Keeps one stream per open pull request.
    follow: (numbers: number[]) => {
      const wanted = new Set(numbers);
      for (const number of open.keys()) {
        if (!wanted.has(number)) {
          drop(number);
        }
      }
      for (const number of wanted) {
        if (!open.has(number) && (refused.get(number) ?? 0) <= Date.now()) {
          void start(number);
        }
      }
    },
    stop: () => {
      for (const [number, entry] of open) {
        end(number, entry);
      }
    },
  };
};
