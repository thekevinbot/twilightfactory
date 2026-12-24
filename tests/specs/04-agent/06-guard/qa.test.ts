/**
 * The QA agent stages situations on a sample repository, so it alone may run `gh` and `git push`, and there only (#1248).
 * What counts is where each command acts, not whether its line mentions the sample repository (#2013). Seen through
 * Claude Code with tf's mod: a model WireMock answers has the scheduled `qa` agent run each command.
 */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { agentWorld } from '../../../utils/agent-world.ts';
import { guarded } from '../../../utils/guarded.ts';
import { git } from '../../../utils/train-git.ts';

const NO_GH = 'tf-worker: no gh and no git push';
const TF = 'thekevinscott/twilightfactory';
const SAMPLE = 'thekevinbot/sample-repo';

const clones = mkdtempSync(path.join(tmpdir(), 'tf-qa-'));
const sample = path.join(clones, 'scratch');
const other = path.join(clones, 'other');

// A checkout of `repo` whose pushes fail at once, as https is off in it.
const clone = (dir: string, repo: string) => {
  git(clones, 'init', '-q', dir);
  git(dir, 'config', 'protocol.https.allow', 'never');
  git(dir, 'remote', 'add', 'origin', `https://github.com/${repo}.git`);
};

clone(sample, SAMPLE);
clone(other, TF);

// Origin's main has an agent named `name` that never ran, so tf starts it at once.
const scheduled = (name: string) => async () => {
  const made = await agentWorld();
  const { cwd } = made;
  const dir = path.join(cwd, 'agents', name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    path.join(dir, 'agent.json'),
    JSON.stringify({ name, cron: '0 0 1 1 *', label: name, active: true }),
  );
  writeFileSync(path.join(dir, 'system.md'), 'You stage situations.\n');
  git(cwd, 'add', 'agents');
  git(cwd, 'commit', '-q', '-m', 'agents');
  git(cwd, 'push', '-q', 'origin', 'HEAD:main');
  return { ...made, sha: git(cwd, 'rev-parse', 'HEAD') };
};

const ON_SAMPLE = [
  `gh pr list -R ${SAMPLE}`,
  `gh issue close 3 --repo ${SAMPLE}`,
  `cd ${sample} && gh pr create --fill`,
  `cd ${sample}; gh pr list`,
  `cd ${sample} && git push -q origin main`,
  `git -C ${sample} push origin main`,
];
const ELSEWHERE = [
  'gh pr list',
  'git push origin agent-qa',
  `gh issue create -R ${TF} --title x`,
  `gh pr comment 5 -R ${TF} -b x --repo ${SAMPLE}`,
  `git push -q origin qa-draft; gh pr create -R ${SAMPLE} --fill`,
  'git push origin main; echo sample-repo',
  'git push origin main # sample-repo',
  `git -C ${other} push origin main && cat /tmp/sample-repo/notes`,
  // What the shell turns into -R on tf's own repository (#2024).
  `cd ${sample} && gh pr comment 5 {-R,${TF}} -b x`,
  `cd ${sample} && R='-R ${TF}'; gh pr comment 5 $R -b x`,
];

/** The scheduled agent named `qa`. */
describe('The QA agent', () => {
  const qa = guarded({
    world: scheduled('qa'),
    claims: false,
    agents: [
      { has: 'You stage situations.', commands: [...ON_SAMPLE, ...ELSEWHERE] },
    ],
  });

  /** By flag, from inside a clone of it, or with `git -C` on one. The push from a clone once was refused (#2013). */
  test('may run gh and git push on the sample repository', () => {
    expect(qa.stopped(ON_SAMPLE)).toEqual([]);
  });

  /** A command with no repository acts on tf's own, and a mention of the sample one later in the line changes nothing. */
  test('may not run them on any other', () => {
    expect(qa.refused(ELSEWHERE, NO_GH)).toEqual(ELSEWHERE);
  });
});

/** Any other scheduled agent. */
describe('Another scheduled agent', () => {
  const review = guarded({
    world: scheduled('review'),
    claims: false,
    agents: [{ has: 'You stage situations.', commands: ON_SAMPLE }],
  });

  /** The exception is the QA agent's own (#1248). tf gives an agent the GitHub data it needs (#1395). */
  test('may not run gh or git push on the sample repository either', () => {
    expect(review.refused(ON_SAMPLE, NO_GH)).toEqual(ON_SAMPLE);
  });
});
