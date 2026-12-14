import { execFileSync } from 'node:child_process';

export const admin = <T = unknown>(route: string, data?: unknown, method = data === undefined ? 'GET' : 'POST'): T => {
  const args = ['-sS', '--fail-with-body', '--noproxy', '*', '--max-time', '15', '-X', method, '-H', 'Content-Type: application/json'];
  const endpoint = `${process.env.WIREMOCK_URL ?? 'http://wiremock:8080'}/__admin/${route}`;
  let result: string;
  try {
    result = execFileSync('curl', [...args, ...(data === undefined ? [] : ['--data-binary', '@-']), endpoint], {
      input: data === undefined ? undefined : JSON.stringify(data),
      encoding: 'utf8',
      // A large fixture's mappings come back whole from the calls that list or remove them.
      maxBuffer: 256 * 1024 * 1024,
    });
  } catch (error) {
    // biome-ignore lint/style/useErrorCause: the cause carries curl's whole output, which vitest copies to its main process with each failure.
    throw new Error(`WireMock ${method} ${route}: ${(error as Error).message}`);
  }
  return (result ? JSON.parse(result) : undefined) as T;
};
