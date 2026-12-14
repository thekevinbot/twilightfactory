import type { ChildProcess } from 'node:child_process';
import { stripVTControlCharacters } from 'node:util';

// A server that prints its URL once it listens: resolves with that URL and a stop.
export const served = (child: ChildProcess, name: string) =>
  new Promise<{ url: string; stop: () => void }>((resolve, reject) => {
    let out = '';
    const stop = () => {
      child.kill('SIGKILL');
    };
    const read = (chunk: Buffer) => {
      out += String(chunk);
      const url = /http:\/\/\S+/.exec(stripVTControlCharacters(out))?.[0];
      if (url) {
        resolve({ url, stop });
      }
    };
    child.stdout?.on('data', read);
    child.stderr?.on('data', read);
    child.on('exit', code =>
      reject(new Error(`${name} exited ${code}:\n${out}`)),
    );
  });
