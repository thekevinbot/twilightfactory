/**
 * tf's loop after a failed GitHub sign-in (#1384). The first device-flow sign-in expires and the second succeeds; the
 * issue machines must start then, not only on a first sign-in that worked. The claimed issue is in the sync's store
 * (#3396), and GitHub's sign-in endpoints are WireMock's.
 */
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { until } from '../../../utils/delivery.ts';
import { admin, idleGitHub } from '../../../utils/github.ts';
import { runLoop } from '../../../utils/loop.ts';
import { checkout } from '../../../utils/repo.ts';
import { mainRun, seedStore } from '../../../utils/store.ts';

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
