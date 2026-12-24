import { ServerResponse } from 'node:http';
import type { ProxyOptions } from 'vite';
import { loopUrl } from './active-session.js';

const NO_LOOP = JSON.stringify({ error: "tf isn't running" });

export const noLoop = (res: ServerResponse) => res.writeHead(503, { 'content-type': 'application/json' }).end(NO_LOOP);

// tf's loop answers /api on its port, with the handler its socket serves. With no loop there is nothing to read (#1474).
export const toLoop = (repo: string): ProxyOptions => {
  let to: ProxyOptions = {};
  return {
    rewrite: pathname => pathname.replace(/^\/api/, ''),
    configure: (proxy, options) => {
      to = options;
      proxy.on('error', (_error, _req, res) => {
        if (res instanceof ServerResponse && !res.headersSent) {
          noLoop(res);
        } else {
          res.destroy();
        }
      });
      // A loop that dies mid-answer leaves the page's open stream hanging unless it ends too, so the page can follow again (#2265).
      proxy.on('proxyRes', (proxyRes, _req, res) => {
        proxyRes.on('close', () => {
          if (!proxyRes.complete) {
            res.destroy();
          }
        });
      });
    },
    // Asked for each request, as a loop that starts again can be on another port.
    bypass: async (req, res) => {
      to.target = await loopUrl(repo);
      if (to.target === undefined && res) {
        noLoop(res);
        return req.url;
      }
    },
  };
};
