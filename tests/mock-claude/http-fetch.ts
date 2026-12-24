import http from 'node:http';

interface Request {
  method?: string;
  socketPath?: string;
  timeoutMs?: number;
  headers?: Record<string, string>;
  body?: string;
}

const answered = (response: http.IncomingMessage) =>
  new Promise<string>((resolve, reject) => {
    let text = '';
    response
      .setEncoding('utf8')
      .on('data', (chunk: string) => {
        text += chunk;
      })
      .on('end', () => resolve(text))
      .on('error', reject);
  });

// $.http.fetch, which unlike Node's own takes a socket's path.
export const httpFetch = (url: string, { method = 'GET', socketPath, timeoutMs = 30_000, headers, body }: Request = {}) =>
  new Promise((resolve, reject) => {
    const { hostname, port, pathname, search } = new URL(url);
    const signal = AbortSignal.timeout(timeoutMs);
    const failed = (error: Error) => reject(signal.aborted ? new Error(`aborted: no complete answer within ${timeoutMs} ms`) : error);
    http
      .request({ socketPath, hostname, port, path: pathname + search, method, headers, signal }, response => {
        const status = response.statusCode ?? 0;
        answered(response).then(text => resolve({ ok: status >= 200 && status < 300, status, text, headers: response.headers }), failed);
      })
      .on('error', failed)
      .end(body);
  });
