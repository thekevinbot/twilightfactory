/**
 * tf with no GitHub token shows a code to sign in with, and waits. A new build must still replace it then, as the
 * sign-in may be what the new code fixes (#597, #3396).
 */
import { appendFileSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, test } from 'vitest';
import { admin, idleGitHub } from '../../../utils/github.ts';
import { runLoop } from '../../../utils/loop.ts';
import { seedStore } from '../../../utils/store.ts';
import { tfBuild } from '../../../utils/tf-build.ts';
import { trainStore } from '../../../utils/train.ts';
import { trainCheckout } from '../../../utils/train-git.ts';
import { until } from '../../../utils/until.ts';
import { whenDone } from '../../../utils/when-done.ts';

const repo = 'acme/widgets';
const CODE = 'WDJB-MJHT';

// GitHub's sign-in for one client id: it gives a code, and nobody enters it.
const nobodySignsIn = async (clientId: string, token: string) => {
  const post = (urlPath: string, jsonBody: object) => ({
    priority: 1,
    metadata: { token },
    request: {
      method: 'POST',
      urlPath,
      bodyPatterns: [{ contains: clientId }],
    },
    response: {
      status: 200,
      jsonBody,
      headers: { 'content-type': 'application/json' },
    },
  });
  await admin('mappings/import', {
    method: 'POST',
    body: JSON.stringify({
      mappings: [
        post('/login/device/code', {
          device_code: clientId,
          user_code: CODE,
          verification_uri: 'https://github.com/login/device',
          expires_in: 900,
          interval: 1,
        }),
        post('/login/oauth/access_token', {
          error: 'authorization_pending',
          error_description: 'The authorization request is still pending.',
        }),
      ],
    }),
  });
};

/** tf shows its code, nobody enters it, and tf's own code changes on disk. */
describe('A build that changes while tf waits for a sign-in', () => {
  let ended: number | null | undefined;
  beforeAll(async () => {
    const build = tfBuild();
    const checkout = await trainCheckout(repo, []);
    const github = await idleGitHub(repo, checkout.main);
    const clientId = `Iv1.${randomUUID().replaceAll('-', '')}`;
    await nobodySignsIn(clientId, github.token);
    await seedStore(checkout.cwd, trainStore(checkout, []));
    const loop = await runLoop(
      checkout.cwd,
      {
        ...github.env,
        GH_TOKEN: '',
        GITHUB_TOKEN: '',
        GH_CONFIG_DIR: await mkdtemp(path.join(tmpdir(), 'tf-gh-')),
        TF_GITHUB_CLIENT_ID: clientId,
      },
      { cli: build.cli },
    );
    whenDone(async () => {
      loop.stop();
      await github.stop();
    });
    if (!(await until(() => loop.output().includes(CODE), 30_000))) {
      throw new Error(`no code:\n${loop.output()}${loop.errors()}`);
    }
    appendFileSync(build.file('index.js'), '\n// rebuilt\n');
    void loop.exited.then(code => {
      ended = code;
    });
    await until(() => ended !== undefined, 10_000);
  }, 60_000);

  /** It used to wait for the sign-in before it ended, so it ran the old code until someone signed in. */
  test('tf ends without waiting for the sign-in', () => {
    expect(ended).toBe(0);
  });
});
