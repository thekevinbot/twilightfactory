/**
 * tf without a GitHub token, as on a new machine. It signs in through GitHub's device flow, where a person types a code
 * into GitHub's page, so the code has to reach them (#3396).
 */
import { randomUUID } from 'node:crypto';
import { describe, test } from 'vitest';
import { claudePool, repo, shown } from '../../../utils/claude-pool.ts';
import { admin } from '../../../utils/github.ts';
import { checkout } from '../../../utils/repo.ts';

const BOOT_MS = 30_000;
const CODE = 'WDJB-MJHT';
const clientId = `Iv1.${randomUUID().replaceAll('-', '')}`;

// GitHub's device flow for this client id: a code, which nobody has typed in yet.
const waitingSignIn = () => {
  const post = (urlPath: string, jsonBody: object) => ({
    priority: 1,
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
  return admin('mappings/import', {
    method: 'POST',
    body: JSON.stringify({
      mappings: [
        post('/login/device/code', {
          device_code: clientId,
          user_code: CODE,
          verification_uri: 'https://github.com/login/device',
          expires_in: 900,
          interval: 5,
        }),
        post('/login/oauth/access_token', {
          error: 'authorization_pending',
          error_description: 'The user has not entered the code yet.',
        }),
      ],
    }),
  });
};

/** Neither the environment nor gh has a token, and tf has saved none. */
describe('No GitHub token', () => {
  const claude = claudePool({
    tests: 1,
    env: {
      GH_TOKEN: '',
      GITHUB_TOKEN: '',
      GH_CONFIG_DIR: '/nonexistent',
      TF_GITHUB_CLIENT_ID: clientId,
    },
    world: async () => {
      await waitingSignIn();
      return checkout(repo);
    },
    started: async term => {
      await shown(term.getByText(CODE), BOOT_MS);
    },
  });

  /** Until the code is typed in tf can do nothing, so the chat gives it with the page to type it on. */
  test('The chat gives the code and where to enter it', async () => {
    await shown(
      claude().term.getByText(
        `sign in to GitHub: enter ${CODE} at https://github.com/login/device`,
      ),
    );
  });
});
