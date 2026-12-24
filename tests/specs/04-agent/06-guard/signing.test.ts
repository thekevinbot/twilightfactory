/**
 * An agent signs its commits with the bot's key, never Kevin's. Agents once signed with Kevin's GPG key, and its
 * passphrase prompt opened in the pane (#197). Seen through Claude Code with tf's mod: a model WireMock answers has the
 * agent commit, and each signer is a script that logs its call.
 */
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { agentWorld, worktreeOf } from '../../../utils/agent-world.ts';
import { guarded } from '../../../utils/guarded.ts';
import { git } from '../../../utils/train-git.ts';

const dir = mkdtempSync(path.join(tmpdir(), 'tf-signing-'));
const inDir = (name: string) => path.join(dir, name);

const signer = (name: string, body: string) => {
  const log = inDir(`${name}.log`);
  writeFileSync(
    inDir(name),
    `#!/bin/sh\nprintf '%s\\n' "$@" >> ${log}\n${body}\n`,
  );
  chmodSync(inDir(name), 0o755);
  return inDir(name);
};

/** Kevin's global git config signs with gpg, and the bot's identity in GIT_CONFIG_* with its SSH key, as on Kevin's box. */
describe("An agent's commit", () => {
  const key = inDir('robot.pub');
  writeFileSync(key, 'ssh-ed25519 AAAA robot\n');
  writeFileSync(
    inDir('gitconfig'),
    `[user]\n\tname = Kevin\n\temail = kevin@example.com\n\tsigningkey = KEVIN\n[gpg]\n\tprogram = ${signer('kevin', 'exit 1')}\n[commit]\n\tgpgsign = true\n`,
  );
  const bot = signer(
    'bot',
    `for last; do :; done; printf 'bot-signature' > "$last.sig"`,
  );
  const agent = guarded({
    world: agentWorld,
    env: {
      GIT_CONFIG_GLOBAL: inDir('gitconfig'),
      GIT_CONFIG_COUNT: '3',
      GIT_CONFIG_KEY_0: 'gpg.format',
      GIT_CONFIG_VALUE_0: 'ssh',
      GIT_CONFIG_KEY_1: 'user.signingkey',
      GIT_CONFIG_VALUE_1: key,
      GIT_CONFIG_KEY_2: 'gpg.ssh.program',
      GIT_CONFIG_VALUE_2: bot,
    },
    agents: [
      {
        has: 'Work on issue #91',
        commands: ['git commit --allow-empty -m "Fix the widget"'],
      },
    ],
  });

  /** The commit on the issue's branch carries the bot's signature, and Kevin's signer was never called. */
  test("is signed with the bot's key", () => {
    const commit = git(
      worktreeOf(agent.cwd(), 91),
      'cat-file',
      'commit',
      'HEAD',
    );
    expect(commit).toContain('gpgsig bot-signature');
    expect(commit).toContain('Fix the widget');
    expect(readFileSync(inDir('bot.log'), 'utf8').split('\n')).toContain(key);
    expect(existsSync(inDir('kevin.log'))).toBe(false);
  });
});
