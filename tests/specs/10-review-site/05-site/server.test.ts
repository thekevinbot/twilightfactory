/**
 * `tf review-server` prints one address and serves the review site there. Kevin keeps that address open, from this
 * machine or another, so it is one he picks in the config, and one that keeps answering (#1401, #2442, #3221).
 */
import { spawn } from 'node:child_process';
import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, test } from 'vitest';
import { openPage } from '../../../utils/browser.ts';
import { repo } from '../../../utils/claude-pool.ts';
import { until } from '../../../utils/delivery.ts';
import { checkout } from '../../../utils/repo.ts';
import { served } from '../../../utils/serve.ts';
import { serveWebPane } from '../../../utils/web-pane.ts';
import { whenDone } from '../../../utils/when-done.ts';

// Any 127.x address is this machine, so it stands in for a name only one machine has.
const HOST = '127.0.0.2';
const PACKAGE = fileURLToPath(
  new URL('../../../../packages/twilight-factory/', import.meta.url),
);

const freePort = () =>
  new Promise<number>(resolve => {
    const probe = createServer().listen(0, HOST, () => {
      const at = probe.address();
      probe.close(() => resolve(typeof at === 'object' && at ? at.port : 0));
    });
  });

const configured = async (config: string, local?: string) => {
  const { cwd } = await checkout(repo);
  writeFileSync(path.join(cwd, '.twilightfactory.toml'), config);
  if (local) {
    writeFileSync(path.join(cwd, '.twilightfactory.local.toml'), local);
  }
  return cwd;
};

const serveIn = async (cwd: string, env: Record<string, string> = {}) => {
  const { url, stop } = await serveWebPane({ cwd, env });
  whenDone(stop);
  return url;
};

const title = async (url: string) =>
  /<title>(?<title>.*)<\/title>/.exec(await (await fetch(url)).text())?.groups
    ?.title;

/** With nothing set, tf picks the port from the checkout's path, so each session of a checkout names the same one. */
describe('With no port set', () => {
  let url = '';
  beforeAll(async () => {
    url = await serveIn(await configured('[review.server]\n'));
  }, 60_000);

  /** Linux hands out ports from this range to outgoing connections. One of those held the site's port on a busy runner, and the site never came up (#2442). */
  test('The site takes a port no outgoing connection can hold', async () => {
    const [low = 0, high = 0] = readFileSync(
      '/proc/sys/net/ipv4/ip_local_port_range',
      'utf8',
    )
      .trim()
      .split(/\s+/)
      .map(Number);
    const port = Number(new URL(url).port);
    expect(port < low || port > high).toBe(true);
    expect(await title(url)).toBe('tf review');
  });
});

/** The committed file holds what every machine shares, and a file git ignores holds this machine's own values (#1401). */
describe('With a port in the shared config and a host in the local one', () => {
  let cwd = '';
  let port = 0;
  let url = '';
  let again = '';
  beforeAll(async () => {
    port = await freePort();
    cwd = await configured(
      `[review.server]\nhost = "127.0.0.3"\nport = ${port}\n`,
      `[review.server]\nhost = "${HOST}"\n`,
    );
    url = await serveIn(cwd);
    again = await serveIn(cwd);
  }, 60_000);

  /** Kevin opens the printed address from another machine, so it names the host he set. */
  test('The site answers at that host and port, and prints them', async () => {
    expect(url).toBe(`http://${HOST}:${port}/`);
    expect(await title(url)).toBe('tf review');
  });

  /** Two sessions in one checkout share one site, so a second start prints the first one's address and ends (#1401). */
  test('A second start prints the same address', () => {
    expect(again).toBe(url);
  });
});

/** Sites run side by side: one per checkout, and tf's own specs start many. They share the page's built libraries, one set for each NODE_ENV. */
describe('A site with others starting beside it', () => {
  const drawn: string[] = [];
  const draws = async (url: string) => {
    const { page } = await openPage(new URL('mod/', url).href);
    return page
      .locator('.mod-pane .failure-rows')
      .waitFor({ timeout: 5000 })
      .then(
        () => 'drawn',
        () => 'blank',
      );
  };
  beforeAll(async () => {
    const own = await configured('[review.server]\nport = 0\n');
    const first = await serveIn(own);
    const mine = process.env.NODE_ENV ?? '';
    // Pages open for as long as the others take to start.
    for (const NODE_ENV of [
      mine,
      mine === 'production' ? 'development' : 'production',
    ]) {
      const drawing = { done: false };
      const other = serveIn(await configured('[review.server]\nport = 0\n'), {
        NODE_ENV,
      }).finally(() => {
        drawing.done = true;
      });
      do {
        drawn.push(await draws(first));
      } while (!drawing.done);
      drawn.push(await draws(await other));
    }
  }, 60_000);

  /** One site rebuilt the libraries under another's page, which then never drew (#3278, #3454). */
  test('Every page draws', () => {
    expect(drawn).toEqual(drawn.map(() => 'drawn'));
  });
});

/** tf rebuilds itself after a merge, while the site Kevin has open runs on the old build. */
describe('After tf is rebuilt', () => {
  const REBUILT = 'rebuilt-tf';
  const settings = (site: string) =>
    fetch(new URL('/@vite/env', site)).then(
      answer => answer.text(),
      () => '',
    );
  let url = '';
  let before = '';
  beforeAll(async () => {
    const dist = mkdtempSync(path.join(PACKAGE, 'dist-spec-'));
    whenDone(() => rmSync(dist, { recursive: true, force: true }));
    cpSync(path.join(PACKAGE, 'dist'), dist, { recursive: true });
    const cwd = await configured(
      `[review.server]\nhost = "${HOST}"\nport = ${await freePort()}\n`,
    );
    const site = await served(
      spawn('node', [path.join(dist, 'cli.js'), 'review-server'], { cwd }),
      'tf review-server',
    );
    whenDone(site.stop);
    ({ url } = site);
    before = await settings(url);
    const server = path.join(dist, 'review-server.js');
    writeFileSync(
      server,
      readFileSync(server, 'utf8').replace(
        'process.env.TF_FADE_HOLD_MS',
        JSON.stringify(REBUILT),
      ),
    );
    await until(async () => (await settings(url)).includes(REBUILT), 45_000);
  }, 60_000);

  /** The page's scripts come from the new build, so a site left on the old one drew nothing on two tabs (#3221). */
  test('The site moves to the new build at the same address', async () => {
    expect(before).not.toContain(REBUILT);
    expect(await settings(url)).toContain(REBUILT);
    expect(await title(url)).toBe('tf review');
  });
});
