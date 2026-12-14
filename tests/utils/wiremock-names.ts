import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const replay = (process.env.NETWORK ?? 'replay') === 'replay';
export const fixturePath = (fixture: string) => (path.isAbsolute(fixture) ? fixture : fileURLToPath(new URL(`../fixtures/${fixture}`, import.meta.url)));
export const wiremockToken = (log: string, token: string) => (!replay || token.endsWith(`_${log}`) ? token : `${token}_${log}`);
export const installationId = (log: string) => Number.parseInt(createHash('sha256').update(log).digest('hex').slice(0, 12), 16);
export const regexEscape = (value: string) => value.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&');
export const id = (value: string) =>
  createHash('sha256')
    .update(value)
    .digest('hex')
    .slice(0, 32)
    .replace(/^(?<a>.{8})(?<b>.{4})(?<c>.{4})(?<d>.{4})(?<e>.{12})$/, '$1-$2-$3-$4-$5');
// Fixtures answer for thekevinscott/twilightfactory; a spec with a repository of its own gets them under its name.
export const forRepo = (urlPath: string, repo?: string) =>
  repo ? urlPath.replace(/^\/repos\/thekevinscott\/twilightfactory(?=\/|$)/, `/repos/${repo}`) : urlPath;
