/**
 * The review site reads tf's loop over a port on this machine. Any program can hold that port first, such as the loop of
 * another repository. The site then showed that program's answers as its own, and its buttons would have acted there
 * (#3396).
 */
import { readdirSync, readFileSync, readlinkSync } from 'node:fs';
import { createServer } from 'node:http';
import { beforeAll, describe, expect, test } from 'vitest';
import { openIssue, repo } from '../../../utils/claude.ts';
import { idleGitHub } from '../../../utils/github.ts';
import { runLoop } from '../../../utils/loop.ts';
import { checkout } from '../../../utils/repo.ts';
import { seedStore } from '../../../utils/store.ts';
import { until } from '../../../utils/until.ts';
import { serveWebPane } from '../../../utils/web-pane.ts';
import { whenDone } from '../../../utils/when-done.ts';

const LISTENING = '0A';

// The port a process listens on, from /proc, or 0 with none.
const portOf = (pid: number) => {
  const open = readdirSync(`/proc/${pid}/fd`).map(fd => {
    try {
      return readlinkSync(`/proc/${pid}/fd/${fd}`);
    } catch {
      return '';
    }
  });
  const line = readFileSync(`/proc/${pid}/net/tcp`, 'utf8')
    .split('\n')
    .map(each => each.trim().split(/\s+/))
    .find(
      ([, , , state, , , , , , inode]) =>
        state === LISTENING && open.includes(`socket:[${inode}]`),
    );
  return Number.parseInt(line?.[1]?.split(':')[1] ?? '0', 16);
};

/** Another program holds the port tf's loop had, and answers there, before the loop starts again. */
describe("With the loop's port held by another program", () => {
  let url = '';
  beforeAll(async () => {
    const { cwd, sha } = await checkout(repo);
    const github = await idleGitHub(repo, sha);
    whenDone(github.stop);
    await seedStore(cwd, {
      'main.json': { branch: 'main', sha },
      ...openIssue(7, 'Fix the retry loop'),
    });
    const first = await runLoop(cwd, github.env);
    whenDone(first.stop);
    await until(() => portOf(first.pid) > 0, 20_000);
    const port = portOf(first.pid);
    first.stop();
    await first.exited;
    const other = createServer((_req, res) => res.end('{"other":true}'));
    whenDone(() => other.close());
    await new Promise<void>(resolve => {
      other.listen(port, '127.0.0.1', resolve);
    });
    const loop = await runLoop(cwd, first.env);
    whenDone(loop.stop);
    const site = await serveWebPane({ cwd, env: loop.env });
    whenDone(site.stop);
    ({ url } = site);
    await until(async () => (await fetch(new URL('api/pane', url))).ok, 20_000);
  }, 60_000);

  /** Kevin reads his own repository's issues there, whatever else runs on the machine (#3396). */
  test("The site still shows its own loop's issues", async () => {
    const pane = await fetch(new URL('api/pane', url));
    expect(await pane.text()).toContain('Fix the retry loop');
  });
});
