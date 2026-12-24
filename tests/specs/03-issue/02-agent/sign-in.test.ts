/**
 * Where tf gets its GitHub token: its environment, then gh, then its own sign-in, which it keeps for the next start.
 * After a failed GitHub sign-in it tries again (#1384). The first device-flow sign-in expires and the second succeeds; the
 * issue machines must start then, not only on a first sign-in that worked. The claimed issue is in the sync's store
 * (#3396), and GitHub's sign-in endpoints are WireMock's.
 */
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { WAIT_MS } from '../../../utils/delivery.ts';
import { admin, idleGitHub } from '../../../utils/github.ts';
import { runLoop } from '../../../utils/loop.ts';
import { checkout } from '../../../utils/repo.ts';
import { mainRun, seedStore } from '../../../utils/store.ts';
import { until } from '../../../utils/until.ts';

const repo = 'acme/widgets';

// GitHub's device flow for one client id: a code, then an expired token, then the token the harness's stubs answer.
const deviceFlow = async (clientId: string, token: string) => {
  const scenario = `sign-in-${clientId}`;
  const post = (url: string, body: object, state: Record<string, string>) => ({
    priority: 1,
    metadata: { token },
    scenarioName: scenario,
    ...state,
    request: {
      method: 'POST',
      urlPath: url,
      bodyPatterns: [{ contains: clientId }],
    },
    response: {
      status: 200,
      jsonBody: body,
      headers: { 'content-type': 'application/json' },
    },
  });
  await admin('mappings/import', {
    method: 'POST',
    body: JSON.stringify({
      mappings: [
        post(
          '/login/device/code',
          {
            device_code: clientId,
            user_code: 'WDJB-MJHT',
            verification_uri: 'https://github.com/login/device',
            expires_in: 900,
            interval: 1,
          },
          {},
        ),
        post(
          '/login/oauth/access_token',
          {
            error: 'expired_token',
            error_description: 'The device_code has expired.',
          },
          { requiredScenarioState: 'Started', newScenarioState: 'expired' },
        ),
        post(
          '/login/oauth/access_token',
          { access_token: token, token_type: 'bearer', scope: 'repo' },
          { requiredScenarioState: 'expired' },
        ),
      ],
    }),
  });
};

// How far the device flow of `clientId` has got: 'Started', then 'expired'.
const signInState = async (clientId: string) => {
  const { scenarios } = (await admin('scenarios')) as {
    scenarios: { name: string; state: string }[];
  };
  return scenarios.find(({ name }) => name === `sign-in-${clientId}`)?.state;
};

const NO_TOKEN = { GH_TOKEN: '', GITHUB_TOKEN: '' };

const emptyDir = (name: string) => mkdtemp(path.join(tmpdir(), name));

// A PATH whose `gh auth token` runs `answer`. The real one takes a tenth of a second to start.
const ghOnPath = async (answer: string) => {
  const bin = await emptyDir('tf-bin-');
  await writeFile(
    path.join(bin, 'gh'),
    `#!/bin/sh\n[ "$*" = "auth token" ] && ${answer}\n`,
    { mode: 0o755 },
  );
  return `${bin}:${process.env.PATH}`;
};

// tf's loop, waiting for its first sync.
const started = async (cwd: string, env: Record<string, string>) => {
  const loop = await runLoop(cwd, env);
  if (
    !(await until(() => /^tick: scheduled 1$/m.test(loop.output()), 30_000))
  ) {
    loop.stop();
    throw new Error(`tf did not start:\n${loop.output()}${loop.errors()}`);
  }
  return loop;
};

// Main untested, so a signed-in tf starts its tests.
const seedUntested = (cwd: string, sha: string) =>
  seedStore(cwd, {
    'main.json': { branch: 'main', sha },
    [`statuses/${sha}.json`]: { sha, statuses: [] },
  });

// How often tf started main's tests, with the token GitHub answers.
const dispatches = async (github: Awaited<ReturnType<typeof idleGitHub>>) =>
  (await github.writes()).filter(write => write.endsWith('/dispatches')).length;

// tf signed in by device flow, stopped, and started again in a new checkout with no way to sign in.
const restarted = async () => {
  const before = await checkout(repo);
  const github = await idleGitHub(repo, before.sha);
  const clientId = `Iv1.${randomUUID().replaceAll('-', '')}`;
  await deviceFlow(clientId, github.token);
  const env = {
    ...github.env,
    ...NO_TOKEN,
    // Signed out.
    PATH: await ghOnPath('exit 1'),
  };
  await seedUntested(before.cwd, before.sha);
  const first = await runLoop(before.cwd, {
    ...env,
    TF_GITHUB_CLIENT_ID: clientId,
    TF_REFRESH_MS: '200',
  });
  const acted = await until(async () => (await dispatches(github)) > 0, 30_000);
  first.stop();
  if (!acted) {
    throw new Error(`tf did not sign in:\n${first.output()}${first.errors()}`);
  }
  const { cwd, sha } = await checkout(repo);
  const loop = await started(cwd, env);
  return { cwd, sha, github, loop, acted: await dispatches(github) };
};

// tf beside a gh whose `gh auth token` prints the harness's token.
const withGh = async () => {
  const { cwd, sha } = await checkout(repo);
  const github = await idleGitHub(repo, sha);
  const loop = await started(cwd, {
    ...github.env,
    ...NO_TOKEN,
    PATH: await ghOnPath(`echo ${github.token}`),
  });
  return { cwd, sha, github, loop };
};

/** Signing in again after a failed first try. */
describe('Sign-in retry', () => {
  let loop: Awaited<ReturnType<typeof runLoop>>;
  let github: Awaited<ReturnType<typeof idleGitHub>>;
  // tf starts, and its first sign-in expires.
  beforeEach(async () => {
    const { cwd, sha } = await checkout(repo);
    github = await idleGitHub(repo, sha);
    const clientId = `Iv1.${randomUUID().replaceAll('-', '')}`;
    await deviceFlow(clientId, github.token);
    await seedStore(cwd, {
      'main.json': { branch: 'main', sha },
      'runs/1.json': mainRun(1, sha),
      [`statuses/${sha}.json`]: { sha, statuses: [] },
      'issues/12.json': {
        number: 12,
        title: 'Make the widget blue',
        body: '',
        state: 'open',
        labels: ['claim'],
        author: 'thekevinbot',
        url: `https://github.com/${repo}/issues/12`,
        createdAt: '2026-12-14T00:00:00Z',
      },
    });
    loop = await runLoop(cwd, {
      ...github.env,
      GH_TOKEN: '',
      GITHUB_TOKEN: '',
      GH_CONFIG_DIR: await mkdtemp(path.join(tmpdir(), 'tf-gh-')),
      TF_GITHUB_CLIENT_ID: clientId,
    });
    await until(
      async () => (await signInState(clientId)) === 'expired',
      30_000,
    );
  }, 60_000);
  afterEach(async () => {
    loop.stop();
    await github.stop();
  });

  /** The loop asks the mod to start #12's agent once its second sign-in succeeds (#1384). */
  test('A claimed issue gets its agent once sign-in succeeds after a failed first try', async () => {
    await expect
      .poll(
        () => loop.starts().map(({ kind, number }) => `${kind} #${number}`),
        {
          timeout: 900,
          interval: 10,
        },
      )
      .toContain('issue #12');
  });
});

/** Kevin signed in once, and tf starts again with no token in its environment and gh signed out. */
describe('The start after a sign-in', () => {
  let at: Awaited<ReturnType<typeof restarted>>;
  beforeEach(async () => {
    at = await restarted();
  }, 60_000);
  afterEach(async () => {
    at.loop.stop();
    await at.github.stop();
  });

  /** tf restarts each time it updates itself, so a sign-in that wasn't kept would ask Kevin again every time. */
  test('tf acts with the token it saved and asks for no new code', async () => {
    const { cwd, sha, github, acted } = at;
    await seedUntested(cwd, sha);
    expect(
      await until(async () => (await dispatches(github)) > acted, WAIT_MS),
    ).toBe(true);
  });
});

/** The environment names no token, and gh is signed in. */
describe('A signed-in gh', () => {
  let at: Awaited<ReturnType<typeof withGh>>;
  beforeEach(async () => {
    at = await withGh();
  }, 60_000);
  afterEach(async () => {
    at.loop.stop();
    await at.github.stop();
  });

  /** Anyone who uses gh has signed in already, so tf asks nothing of them. */
  test("tf acts with gh's token", async () => {
    const { cwd, sha, github } = at;
    await seedUntested(cwd, sha);
    expect(
      await until(async () => (await dispatches(github)) > 0, WAIT_MS),
    ).toBe(true);
  });
});
