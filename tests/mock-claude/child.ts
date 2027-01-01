import { type ChildProcess, execFile, spawn } from 'node:child_process';
import { PassThrough } from 'node:stream';

interface Start {
  argv: string[];
  cwd?: string;
  env?: Record<string, string>;
}

interface Run extends Omit<Start, 'argv'> {
  input?: string;
  signal?: AbortSignal;
}

interface Chunk {
  stream: 'stdout' | 'stderr';
  text: string;
}

interface End {
  code: number | null;
  signal: string | null;
}

const running = new Set<ChildProcess>();
const spawned = new Set<ChildProcess>();

const end = (children: Set<ChildProcess>) => {
  for (const child of children) {
    child.kill();
  }
};

// What the mod started with $.process.spawn, which ends with it.
export const endSpawned = () => end(spawned);

export const endChildren = () => {
  end(running);
  end(spawned);
};

const withEnv = (env: Record<string, string> = {}) => ({ ...process.env, ...env });

// $.process.run: it fails only when nothing ran.
export const runProcess = ([file = '', ...args]: string[], { cwd, env, input = '', signal }: Run = {}) =>
  new Promise<{ exitCode: number; stdout: string; stderr: string }>((resolve, reject) => {
    const child = execFile(file, args, { cwd, env: withEnv(env), signal, maxBuffer: 64 * 1024 * 1024 }, (error, stdout, stderr) => {
      running.delete(child);
      if (error && typeof error.code !== 'number' && error.signal === undefined) {
        reject(error);
      } else {
        resolve({ exitCode: typeof error?.code === 'number' ? error.code : Number(error !== null), stdout, stderr });
      }
    });
    running.add(child);
    // A process that never reads what it is given closes the pipe first.
    child.stdin?.on('error', () => undefined).end(input);
  });

// $.process.spawn: its output as it comes, then how it ended. `throw` ends it at once, even while a `next` waits.
export const spawnProcess = ({ argv: [file = '', ...args], cwd, env }: Start) => {
  const child = spawn(file, args, { cwd, env: withEnv(env), stdio: ['ignore', 'pipe', 'pipe'] });
  spawned.add(child);
  const output = new PassThrough({ objectMode: true });
  const chunks: AsyncIterator<Chunk> = output[Symbol.asyncIterator]();
  const ended = Promise.withResolvers<End>();
  child.stdout.setEncoding('utf8').on('data', (text: string) => output.write({ stream: 'stdout', text }));
  child.stderr.setEncoding('utf8').on('data', (text: string) => output.write({ stream: 'stderr', text }));
  child
    .on('error', error => output.destroy(error))
    .on('close', (code, signal) => {
      spawned.delete(child);
      ended.resolve({ code, signal });
      output.end();
    });
  const reader = {
    next: async (): Promise<IteratorResult<Chunk, End>> => {
      const { done, value } = await chunks.next();
      return done ? { done, value: await ended.promise } : { done: false, value };
    },
    throw: async (error: Error) => {
      child.kill();
      output.destroy(error);
      throw error;
    },
    [Symbol.asyncIterator]: () => reader,
  };
  return reader;
};
