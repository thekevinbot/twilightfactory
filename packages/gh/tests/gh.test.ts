/** Specs for how a plain gh function calls GitHub, on `startRun`: what it sends, and that a refusal reaches its caller (#32, #53). */
import { expect, test } from 'vitest';
import * as gh from '../src/index.js';

const repo = 'owner/name';

interface Request {
  method: string;
  url: string;
  authorization: string | null;
  body?: unknown;
}

// An Octokit client whose requests are recorded and answered with `response`.
const fake = (response: unknown, status: number) => {
  const requests: Request[] = [];
  const fetch = async (url: string, init: RequestInit) => {
    requests.push({
      method: init.method ?? 'GET',
      url,
      authorization: new Headers(init.headers).get('authorization'),
      ...(init.body ? { body: JSON.parse(init.body as string) } : {}),
    });
    return new Response(status === 204 ? null : JSON.stringify(response), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  };
  return { github: gh.client('gho_sent', { request: { fetch } }), requests };
};

/** The dispatch carries the run kind as a workflow input, on main, and the token, or GitHub answers as an anonymous caller (#53). */
test('startRun dispatches tests.yml on main with the kind', async () => {
  const { github, requests } = fake(null, 204);
  await gh.startRun(github, repo, 'measured');
  expect(requests).toEqual([
    {
      method: 'POST',
      url: `https://api.github.com/repos/${repo}/actions/workflows/tests.yml/dispatches`,
      authorization: 'token gho_sent',
      body: { ref: 'main', inputs: { kind: 'measured' } },
    },
  ]);
});

/** An API error rejects instead of being swallowed, so tf can tell a call failed (#32). */
test('An API error rejects', async () => {
  const { github } = fake({ message: 'Bad credentials' }, 401);
  await expect(gh.startRun(github, repo, 'plain')).rejects.toThrow('Bad credentials');
});
