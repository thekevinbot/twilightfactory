/**
 * `tf review-server` prints one address and serves the review site there. Kevin keeps that address open, from this
 * machine or another, so it is one he picks in the config, and one that keeps answering (#1401, #2442, #3221).
 */
import { spawn } from 'node:child_process';
import {
  appendFileSync,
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
import { openIssue, repo } from '../../../utils/claude.ts';
import { reviewSite, rowOf } from '../../../utils/mod-tab.ts';
import { checkout } from '../../../utils/repo.ts';
import { served } from '../../../utils/serve.ts';
import { fileWith } from '../../../utils/tf-build.ts';
import { serveWebPane } from '../../../utils/web-pane.ts';
import { whenDone } from '../../../utils/when-done.ts';
import { until } from '../../../utils/until.ts';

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

  /** The page's scripts are served as they were written, so a map back to their source only doubled what a page load fetches (#3396). */
  test("The page's script comes without a source map", async () => {
    const page = await (await fetch(url)).text();
    const { src = '' } =
      /<script type="module" src="(?<src>[^"@]+)"/.exec(page)?.groups ?? {};
    const script = await (await fetch(new URL(src, url))).text();
    expect(script).toContain('import ');
    expect(script).not.toContain('sourceMapping');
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

/** A terminal restored with two sessions in one checkout starts the site twice in the same moment (#1401, #3396). */
describe('Two starts at once in one checkout', () => {
  let port = 0;
  let urls: string[] = [];
  beforeAll(async () => {
    port = await freePort();
    const cwd = await configured(
      `[review.server]\nhost = "${HOST}"\nport = ${port}\n`,
    );
    urls = await Promise.all([serveIn(cwd), serveIn(cwd)]);
  }, 60_000);

  /** One of them loses the port. It waits for the other to answer, so it never prints an error or a dead address. */
  test('Both print the one address, and the site answers there', async () => {
    const url = `http://${HOST}:${port}/`;
    expect(urls).toEqual([url, url]);
    expect(await title(url)).toBe('tf review');
  });
});

/**
 * Sites run side by side: one per checkout, and tf's own specs start many. They share the page's built libraries, one
 * set for each NODE_ENV. The page loads the largest of them, which draws a machine, only once it draws one. Sites start
 * from a terminal and from Claude Code, which the dev server under them tells apart (#3396).
 */
describe.each<{ beside: string; env: Record<string, string> }>([
  {
    beside: 'under another NODE_ENV',
    env: {
      NODE_ENV:
        process.env.NODE_ENV === 'production' ? 'development' : 'production',
    },
  },
  {
    beside: 'on the other side of Claude Code',
    env: { CLAUDECODE: process.env.CLAUDECODE ? '' : '1' },
  },
])('A site with one starting beside it $beside', ({ env }) => {
  const site = reviewSite(openIssue(7, 'Fix the retry loop'));
  let drawn = '';
  beforeAll(async () => {
    const cwd = await configured('[review.server]\nport = 0\n');
    const other = serveIn(cwd, env);
    // Opening a page takes less time than a site takes to start, so the machine is asked for while the other builds.
    const { page } = await openPage(new URL('mod/', site().url).href);
    await rowOf(page, 7).locator('.title').click({ timeout: 20_000 });
    drawn = await page
      .locator('.issue-view .machine .diagram svg')
      .waitFor({ timeout: 10_000 })
      .then(
        () => 'drawn',
        () => 'blank',
      );
    await other;
  }, 60_000);

  /** One site rebuilt the libraries under another's page, which then never drew (#3278, #3454, #3396). */
  test('A machine opened meanwhile draws', () => {
    expect(drawn).toBe('drawn');
  });
});

/** tf rebuilds itself after a merge, while the site Kevin has open runs on the old build. */
describe('After tf is rebuilt', () => {
  const REBUILT = 'rebuilt-tf';
  // In the server's code, and in the page's settings once it runs.
  const HOLD = 'process.env.TF_FADE_HOLD_MS';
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
    const server = fileWith(dist, HOLD);
    const code = readFileSync(server, 'utf8');
    writeFileSync(server, code.replace(HOLD, JSON.stringify(REBUILT)));
    appendFileSync(path.join(dist, 'cli.js'), '\n// rebuilt\n');
    await until(async () => (await settings(url)).includes(REBUILT), 45_000);
  }, 60_000);

  /** The page's scripts come from the new build, so a site left on the old one drew nothing on two tabs (#3221). */
  test('The site moves to the new build at the same address', async () => {
    expect(before).not.toContain(REBUILT);
    expect(await settings(url)).toContain(REBUILT);
    expect(await title(url)).toBe('tf review');
  });
});
