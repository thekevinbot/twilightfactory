/**
 * tf without a GitHub token, as on a new machine. It signs in through GitHub's device flow, where a person types a code
 * into GitHub's page, so the code has to reach them, and typing it once has to be enough (#3396).
 */
import { randomUUID } from 'node:crypto';
import type { Terminal } from 'curtaincall-cli';
import { beforeEach, describe, expect, test } from 'vitest';
import {
  claudePerTest,
  repo,
  sharedClaude,
  shown,
} from '../../../utils/claude.ts';
import { modWithCli } from '../../../utils/agent-world.ts';
import { admin } from '../../../utils/github.ts';
import { checkout } from '../../../utils/repo.ts';
import { until } from '../../../utils/until.ts';

const PAGE = 'https://github.com/login/device';
const TOKEN_URL = '/login/oauth/access_token';
const clientId = `Iv1.${randomUUID().replaceAll('-', '')}`;

const answer = (
  urlPath: string,
  about: string,
  priority: number,
  jsonBody: object,
) => ({
  priority,
  request: { method: 'POST', urlPath, bodyPatterns: [{ contains: about }] },
  response: {
    status: 200,
    jsonBody,
    headers: { 'content-type': 'application/json' },
    transformers: ['response-template'],
  },
});

const answers = (...mappings: ReturnType<typeof answer>[]) =>
  admin('mappings/import', {
    method: 'POST',
    body: JSON.stringify({ mappings }),
  });

// GitHub's device flow for this client id. Each asker gets a code of its own, as on GitHub, and nobody has typed one in.
const waitingSignIn = () =>
  answers(
    answer('/login/device/code', clientId, 2, {
      device_code:
        // biome-ignore lint/security/noSecrets: a template for a made-up code.
        "{{#assign 'code'}}{{randomValue length=8 type='ALPHABETIC' uppercase=true}}{{/assign}}{{code}}",
      user_code: '{{code}}',
      verification_uri: PAGE,
      expires_in: 900,
      interval: 1,
    }),
    answer(TOKEN_URL, clientId, 2, {
      error: 'authorization_pending',
      error_description: 'The user has not entered the code yet.',
    }),
  );

const NO_TOKEN = {
  GH_TOKEN: '',
  GITHUB_TOKEN: '',
  GH_CONFIG_DIR: '/nonexistent',
};

// Neither the environment nor gh has a token, and tf has saved none.
const signedOut = {
  env: { ...NO_TOKEN, TF_GITHUB_CLIENT_ID: clientId },
  world: async () => {
    await waitingSignIn();
    return checkout(repo);
  },
  // The end of the line that gives the code.
  started: (term: Terminal) => shown(term.getByText(PAGE)),
};

// The code the chat gives.
const codeIn = (term: Terminal) =>
  /enter (?<code>[A-Z]{8}) at/.exec(
    term
      .getBuffer()
      .map(row => row.join(''))
      .join('\n'),
  )?.groups?.code;

/** tf starts with no token to be found anywhere. */
describe('No GitHub token', () => {
  const claude = sharedClaude(signedOut);

  /** Until the code is typed in tf can do nothing, so the chat gives it with the page to type it on. */
  test('The chat gives the code and where to enter it', async () => {
    const { term } = claude();
    const code = codeIn(term);
    expect(code).toBeDefined();
    await shown(term.getByText(`sign in to GitHub: enter ${code} at ${PAGE}`));
  });

  /** The part of tf that reads GitHub can't start without a token. The sign-in says that already, so it is no crash. */
  test('The pane shows no failure', () => {
    expect(claude().term.getByText('tf crashed').isVisible()).toBe(false);
  });
});

// The code in the chat is typed in on GitHub's page. Says whether tf read GitHub after it.
const entered = (options: Parameters<typeof claudePerTest>[0]) => {
  const claude = claudePerTest(options);
  let read = false;
  beforeEach(async () => {
    const { github, term } = claude();
    await answers(
      answer(TOKEN_URL, codeIn(term) ?? 'no code', 1, {
        access_token: github.token,
        token_type: 'bearer',
        scope: 'repo',
      }),
    );
    read = await until(
      async () =>
        (await github.requests()).some(({ method }) => method === 'GET'),
      20_000,
    );
  }, 60_000);
  return () => read;
};

/** The code in the chat has been typed in on GitHub's page. */
describe('Once the code is entered', () => {
  const read = entered(signedOut);

  /** The part of tf that reads GitHub asked for a code of its own, which it showed nobody, and waited for that one. */
  test('tf reads GitHub', () => {
    expect(read()).toBe(true);
  });
});

/**
 * The part of tf that reads GitHub ends when it finds no token, and starts again after the sign-in. On a busy machine it
 * can take so long to end that the sign-in comes first.
 */
describe('Once the code is entered while the last reader of GitHub is still ending', () => {
  const read = entered({
    ...signedOut,
    plugin: modWithCli(`
      if (process.argv[2] === 'sync') {
        process.on('exit', code => {
          if (code) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 3000);
        });
      }
    `),
  });

  /** Nothing started it again, so tf read nothing until its next look a minute later (#3396). */
  test('tf reads GitHub', () => {
    expect(read()).toBe(true);
  });
});

/** GitHub gives a code only to an app it knows, and tf was told of none. */
describe('No GitHub token, and no app to sign in with', () => {
  const claude = claudePerTest({
    env: { ...NO_TOKEN, TF_GITHUB_CLIENT_ID: '' },
    world: () => checkout(repo),
    started: term => shown(term.getByText('no GitHub token')),
  });

  /** The pane said main was passing and nothing else, while tf read nothing and started nothing (#3396). */
  test('The chat says what to set or run, and the pane shows no failure', () => {
    const { term } = claude();
    expect(
      term.getByText('sign-in needs TF_GITHUB_CLIENT_ID').isVisible(),
    ).toBe(true);
    expect(term.getByText('run gh auth login').isVisible()).toBe(true);
    expect(term.getByText('tf crashed').isVisible()).toBe(false);
  });
});
