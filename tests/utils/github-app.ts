import { generateKeyPairSync } from 'node:crypto';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

// tf's config folder, holding the app's id and a throwaway key when there is an app; WireMock never checks the key.
export const configFolder = async (
  installationId: number | undefined,
  withKey = true,
) => {
  const config = await mkdtemp(path.join(tmpdir(), 'tf-config-'));
  if (installationId === undefined) {
    return config;
  }
  const dir = path.join(config, 'twilightfactory');
  await mkdir(dir);
  await writeFile(
    path.join(dir, 'github-app.json'),
    JSON.stringify({ appId: 123, installationId }),
  );
  if (!withKey) {
    return config;
  }
  const { privateKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });
  await writeFile(path.join(dir, 'github-app.pem'), privateKey);
  return config;
};
