/**
 * `tf issue create` files an issue (#2662), after a check that nobody filed it before (#2661). It searches the sync's
 * copies of the issues by meaning, with dirsql's embeddings plugin run through `uvx`, and asks a haiku agent whether the
 * closest ones already cover the new issue.
 *
 * The plugin downloads a model, so `uvx` here runs dirsql's own command with a stand-in that embeds by words, and
 * `claude` is a stub that answers yes or no.
 */
import { chmod, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { runTf } from '../../utils/command.ts';
import { idleGitHub } from '../../utils/github.ts';
import { checkout } from '../../utils/repo.ts';
import { seedStore, storedIssue } from '../../utils/store.ts';

const repo = 'acme/widgets';
const DIRSQL = fileURLToPath(
  new URL(
    '../../../packages/twilight-factory/node_modules/.bin/dirsql',
    import.meta.url,
  ),
);

// The plugin's `embed()`, with one of its 512 components per word.
const WORKER = `import { createInterface } from 'node:readline';
const embed = text => {
  const vector = Array(512).fill(0);
  for (const word of String(text).toLowerCase().match(/[a-z0-9]+/g) ?? []) {
    let hash = 0;
    for (const char of word) { hash = (hash * 31 + char.charCodeAt(0)) % 512; }
    vector[hash] += 1;
  }
  return vector;
};
for await (const line of createInterface({ input: process.stdin })) {
  console.log(JSON.stringify({ ok: embed(JSON.parse(line).call[0]) }));
}
`;

const plugin = (dir: string) => `[[dirsql.extension]]
path = ${JSON.stringify(createRequire(import.meta.url)('sqlite-vec').getLoadablePath())}
entrypoint = "sqlite3_vec_init"

[[dirsql.function]]
name = "embed"
args = [1, 2]
command = ${JSON.stringify(`${process.execPath} ${dir}/worker.mjs`)}
deterministic = true
`;

const boot = async () => {
  const { cwd, sha } = await checkout(repo);
  const github = await idleGitHub(repo, sha);
  const bin = await mkdtemp(path.join(tmpdir(), 'tf-create-'));
  const file = (name: string) => path.join(bin, name);
  const script = async (name: string, text: string) => {
    await writeFile(file(name), `#!/bin/sh\n${text}\n`);
    await chmod(file(name), 0o755);
  };
  await Promise.all([
    writeFile(file('worker.mjs'), WORKER),
    writeFile(file('plugin.dirsql.toml'), plugin(bin)),
    script(
      'uvx',
      `while [ "$1" != dirsql ]; do shift; done\nshift\nexec ${DIRSQL} "$@" -c ${file('plugin.dirsql.toml')}`,
    ),
    seedStore(cwd, {
      'issues/5.json': storedIssue(repo, 5, {
        title: 'Paint the widget',
        body: 'It is grey.',
      }),
      'issues/6.json': storedIssue(repo, 6, {
        title: 'Ship on Fridays',
        body: 'Nobody does.',
      }),
    }),
  ]);
  const env = { ...github.env, PATH: `${bin}:${process.env.PATH}` };
  return {
    github,
    haikuSays: (answer: string) =>
      script(
        'claude',
        `printf '%s\\n' "$@" >> ${file('asked')}\necho ${answer}`,
      ),
    asked: () => readFile(file('asked'), 'utf8'),
    searchFails: () => script('uvx', "echo 'no network' >&2\nexit 1"),
    create: (...args: string[]) =>
      runTf(cwd, env, 'issue', 'create', '--json', ...args),
  };
};

let at: Awaited<ReturnType<typeof boot>>;
beforeEach(async () => {
  at = await boot();
}, 60_000);
afterEach(() => at.github.stop(), 60_000);

const FILED = { number: 900, url: `https://github.com/${repo}/issues/900` };
const SAME = ['--title', 'Paint the widget', '--body', 'It is still grey.'];

const posted = async () =>
  (await at.github.requests())
    .filter(({ method }) => method === 'POST')
    .map(({ body }) => JSON.parse(body));

/** #5 asks to paint the widget, and #6 is about something else. */
describe('tf issue create', () => {
  /** Haiku says #5 asks for the same. Only #5 is shown, and nothing is filed. */
  test('shows a duplicate and files nothing', async () => {
    await at.haikuSays('yes');
    const refused = await at.create(...SAME);
    expect(refused.code).toBe(1);
    expect(refused.stderr).toContain('--confirm');
    expect(JSON.parse(refused.stdout)).toEqual({
      similar: [
        {
          number: 5,
          title: 'Paint the widget',
          state: 'open',
          url: `https://github.com/${repo}/issues/5`,
        },
      ],
    });
    expect(await posted()).toEqual([]);
  });

  /** `--confirm` is for one who has read the similar issues and still wants it filed (#2661). */
  test('files a duplicate once confirmed', async () => {
    await at.haikuSays('yes');
    const filed = await at.create(...SAME, '--confirm');
    expect(JSON.parse(filed.stdout)).toEqual(FILED);
    expect(await posted()).toHaveLength(1);
  });

  /** Haiku read the similar issue and says the new one asks for something else. */
  test('files the issue with its labels when haiku says it is new, and prints its number and link', async () => {
    await at.haikuSays('no');
    const filed = await at.create(...SAME, '--label', 'bug', 'icebox');
    expect(filed.stderr).toBe('');
    expect(JSON.parse(filed.stdout)).toEqual(FILED);
    expect(await posted()).toEqual([
      {
        title: 'Paint the widget',
        body: 'It is still grey.',
        labels: ['bug', 'icebox'],
      },
    ]);
    const asked = await at.asked();
    expect(asked).toContain('haiku');
    expect(asked).toContain('#5 (open): Paint the widget');
    expect(asked).not.toContain('Ship on Fridays');
  });

  /** With no `uvx` or no network there is nothing to compare with, and a possible duplicate beats a lost issue (#2661). */
  test('files the issue when the search fails, and says the search failed', async () => {
    await at.searchFails();
    const filed = await at.create(...SAME);
    expect(filed.stderr).toMatch(
      /^tf: couldn't search for similar issues: .*no network/s,
    );
    expect(JSON.parse(filed.stdout)).toEqual(FILED);
    expect(filed.code).toBe(0);
  });

  /** The agent that filed it must know there is no issue (#2662). */
  test('says so when GitHub refuses the issue', async () => {
    await at.github.refuseIssues();
    const { code, stdout, stderr } = await at.create(...SAME, '--confirm');
    expect(stderr).toMatch(
      /^tf: couldn't file the issue: .*No issues today.*\n$/,
    );
    expect(stdout).toBe('');
    expect(code).toBe(1);
  });
});
