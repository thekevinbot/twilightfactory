import { execFile } from 'node:child_process';

// A `tf` command run to its end in `cwd`, whether it fails or not.
export const runTf = (
  cwd: string,
  env: Record<string, string>,
  ...args: string[]
) =>
  new Promise<{ code: number; stdout: string; stderr: string }>(resolve => {
    execFile(
      'tf',
      args,
      { cwd, env: { ...process.env, ...env } },
      (error, stdout, stderr) =>
        resolve({ code: error ? Number(error.code) : 0, stdout, stderr }),
    );
  });
