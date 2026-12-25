import type { idleGitHub } from './github.ts';
import { git, type trainCheckout } from './train-git.ts';
import { polled } from './until.ts';

type Checkout = Awaited<ReturnType<typeof trainCheckout>>;

// Every commit on origin's `ref`, or none when it isn't there. One git process answers for all a test asks of it.
export const commitsOn = (origin: string, ref: string) => {
  try {
    return new Set(git(origin, 'rev-list', ref, '--').split('\n'));
  } catch {
    return new Set<string>();
  }
};

// The pull requests whose heads are on origin's `ref`.
export const ridersOn = (
  { origin, heads }: Pick<Checkout, 'origin' | 'heads'>,
  ref: string,
) => {
  const commits = commitsOn(origin, ref);
  return [...heads].flatMap(([pull, sha]) => (commits.has(sha) ? [pull] : []));
};

// Origin's `name` once tf has pushed it at a head other than `from`.
export const rebuilt = (
  { branch }: Pick<Checkout, 'branch'>,
  name: string,
  from: string,
) =>
  polled(
    () => branch(name),
    sha => sha !== '' && sha !== from,
  );

interface OpenedPull {
  head: string;
  base: string;
  title: string;
  body: string;
}

// What tf sent GitHub to open each pull request, in order.
export const openedPulls = async ({
  requests,
}: Pick<Awaited<ReturnType<typeof idleGitHub>>, 'requests'>) =>
  (await requests())
    .filter(
      ({ method, absoluteUrl }) =>
        method === 'POST' && absoluteUrl.endsWith('/pulls'),
    )
    .map(({ body }) => JSON.parse(body) as OpenedPull);
