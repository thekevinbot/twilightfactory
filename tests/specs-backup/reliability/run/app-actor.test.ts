/**
 * Who tf acts as when it starts runs on GitHub: a configured GitHub App, or the user's token (#101). WireMock never checks the app key's signature, so each test makes a throwaway one.
 */
import { generateKeyPairSync } from 'node:crypto';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect } from 'vitest';
import { test } from 'curtaincall-cli/vitest';
import { wiremockRequests, requestLog, wiremockToken, installationId } from '../../../utils/wiremock.ts';
import { startTf, waitForStatus } from '../../../utils/tf.ts';

const isDispatch = ({ method, url }: { method: string; url: string }) => method === 'POST' && url.endsWith('/actions/workflows/tests.yml/dispatches');

// A throwaway key made for this run; WireMock never checks the signature.
const appConfig = (log: string, { key = true } = {}) => {
  const config = mkdtempSync(path.join(tmpdir(), 'tf-config-'));
  const dir = path.join(config, 'twilightfactory');
  mkdirSync(dir);
  writeFileSync(path.join(dir, 'github-app.json'), JSON.stringify({ appId: 123, installationId: installationId(log) }));
  if (key) {
    const { privateKey } = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
      publicKeyEncoding: { type: 'spki', format: 'pem' },
    });
    writeFileSync(path.join(dir, 'github-app.pem'), privateKey);
  }
  return config;
};

/** A config with no key shows the error and dispatches nothing. A silent fallback would start runs as the wrong actor. */
test('It shows an error instead of falling back when the app config is broken', async ({ terminal }) => {
  const requests = await wiremockRequests();
  const { term } = await startTf(terminal, {
    fixture: 'run/go-plain-app',
    log: requests.log,
    env: { GH_TOKEN: 'gho_run', XDG_CONFIG_HOME: appConfig(requests.log, { key: false }) },
  });
  await waitForStatus(term, /can't read the GitHub App key/);
  expect(requestLog(requests.log).filter(isDispatch)).toEqual([]);
});
