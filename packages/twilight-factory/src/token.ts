import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { deviceSignIn, ghCliToken, type Verification } from 'twilight-gh';

export type { Verification } from 'twilight-gh';

const configDir = () => path.join(process.env.XDG_CONFIG_HOME || path.join(homedir(), '.config'), 'twilightfactory');

const tokenFile = () => path.join(configDir(), 'github-token');

export const appConfigFile = () => path.join(configDir(), 'github-app.json');

const fromFile = async (): Promise<string | undefined> => {
  try {
    return (await readFile(tokenFile(), 'utf8')).trim() || undefined;
  } catch {
    return undefined;
  }
};

const signIn = async (clientId: string, onVerification: (verification: Verification) => void): Promise<string> => {
  const token = await deviceSignIn(clientId, onVerification);
  await mkdir(path.dirname(tokenFile()), { recursive: true, mode: 0o700 });
  await writeFile(tokenFile(), `${token}\n`, { mode: 0o600 });
  return token;
};

export class NoClientIdError extends Error {
  constructor() {
    super('no GitHub token: sign-in needs TF_GITHUB_CLIENT_ID (or set GH_TOKEN, or run gh auth login)');
  }
}

let pendingSignIn: Promise<string> | undefined;

// Environment, then gh's login, then a token tf saved.
export const foundToken = async () => process.env.GH_TOKEN || process.env.GITHUB_TOKEN || (await ghCliToken()) || (await fromFile());

// The token found, or else GitHub's device flow sign-in.
export const githubToken = async (onVerification: (verification: Verification) => void): Promise<string> => {
  const found = await foundToken();
  if (found) {
    return found;
  }
  const clientId = process.env.TF_GITHUB_CLIENT_ID;
  if (!clientId) {
    throw new NoClientIdError();
  }
  pendingSignIn ??= signIn(clientId, onVerification).finally(() => {
    pendingSignIn = undefined;
  });
  return pendingSignIn;
};
