import { execFileSync, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { appendFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, onTestFinished, vi } from 'vitest';
import { systemdEnv } from './user-manager.ts';

// The user manager tf's mod starts its loop in, read from outside as any user would. These specs need a host with
// systemd; each uses a repository name of its own so it never reaches a real tf loop on the same machine.

const whenDone = (done: () => void) => {
  try {
    onTestFinished(done);
  } catch {
    afterAll(done);
  }
};

const unitPart = (repo: string) => repo.replaceAll(/[^A-Za-z0-9]+/g, '-');

export const specRepo = () => `tf-spec/r${randomBytes(4).toString('hex')}`;

export const loopUnit = (repo: string) => `tf-run-${unitPart(repo)}.service`;

export const sessionPrefix = (repo: string) => `tf-session-${unitPart(repo)}-`;

const env = () => ({ ...process.env, ...systemdEnv() });

const systemctl = (...args: string[]) => spawnSync('systemctl', ['--user', ...args], { encoding: 'utf8', env: env() });

export const stopUnit = (unit: string) => {
  systemctl('stop', unit);
  systemctl('reset-failed', unit);
};

// Stops every unit the repository's sessions and loop made, once the test ends.
export const cleanUpUnits = (repo: string) =>
  whenDone(() => {
    for (const unit of units(repo)) {
      stopUnit(unit);
    }
  });

export const units = (repo: string) =>
  systemctl('list-units', '--all', '--plain', '--no-legend', `${sessionPrefix(repo)}*`, loopUnit(repo))
    .stdout.split('\n')
    .map(line => line.trim().split(' ')[0] ?? '')
    .filter(Boolean);

export const unitShow = (unit: string, ...properties: string[]) =>
  Object.fromEntries(
    systemctl('show', unit, ...properties.map(name => `--property=${name}`))
      .stdout.split('\n')
      .filter(Boolean)
      .map(line => {
        const at = line.indexOf('=');
        return [line.slice(0, at), line.slice(at + 1)];
      }),
  ) as Record<string, string>;

export const unitEnvironment = (unit: string) => unitShow(unit, 'Environment').Environment ?? '';

export const unitJournal = (unit: string) =>
  spawnSync('journalctl', ['--user', `--unit=${unit}`, '--output=cat', '--no-pager'], { encoding: 'utf8', env: env() }).stdout;

const dropInPath = (unit: string, file: string) => path.join(env().XDG_RUNTIME_DIR ?? '', 'systemd', 'user', `${unit}.d`, file);

export const dropIn = (unit: string, file: string) => (existsSync(dropInPath(unit, file)) ? readFileSync(dropInPath(unit, file), 'utf8') : undefined);

// A Claude Code session of the repository as tf's mod makes one: a unit that lives as long as `pid`.
export const sessionUnit = (repo: string, pid: number) => {
  const unit = `${sessionPrefix(repo)}${pid}`;
  execFileSync('systemd-run', ['--user', '--collect', `--unit=${unit}`, 'tail', `--pid=${pid}`, '-f', '/dev/null'], { stdio: 'ignore', env: env() });
  whenDone(() => stopUnit(`${unit}.service`));
  return unit;
};

// The repository's loop after it exited while a session still wants it: loaded, inactive, and refused to systemd-run (#698).
export const loadedLoop = (repo: string) => {
  const loop = loopUnit(repo);
  execFileSync('systemd-run', ['--user', `--unit=${loop}`, 'sleep', 'infinity'], { stdio: 'ignore', env: env() });
  const session = `${sessionPrefix(repo)}1.service`;
  execFileSync('systemd-run', ['--user', '--collect', `--unit=${session}`, `--property=Wants=${loop}`, 'tail', '--pid=1', '-f', '/dev/null'], {
    stdio: 'ignore',
    env: env(),
  });
  stopUnit(loop);
  whenDone(() => {
    stopUnit(session);
    stopUnit(loop);
  });
};

// Another Claude Code session of the repository, older than any the spec starts, so it is the one that may write (#625).
export const olderSession = (repo: string) => {
  const session = `${sessionPrefix(repo)}1.service`;
  execFileSync('systemd-run', ['--user', '--collect', `--unit=${session}`, 'tail', '--pid=1', '-f', '/dev/null'], { stdio: 'ignore', env: env() });
  whenDone(() => stopUnit(session));
};

// Each clock tick of tf's mod writes back the loop's drop-ins when one is missing, so removing one and waiting for it
// to return marks a tick from outside.
export const modTicks = async (unit: string, count: number, timeout = 15_000) => {
  for (let tick = 0; tick < count; tick += 1) {
    rmSync(dropInPath(unit, 'restart.conf'), { force: true });
    await vi.waitFor(
      () => {
        if (dropIn(unit, 'restart.conf') === undefined) {
          throw new Error(`no clock tick of tf's mod wrote back ${unit}'s drop-in`);
        }
      },
      { timeout, interval: 50 },
    );
  }
};

// Whether a `journalctl --follow` of the loop's unit, as tf's mod runs, waits for new lines. It finds the journal's end
// only after opening every file, and a line written before then counts as old and never shows.
const following = (repo: string) =>
  readdirSync('/proc').some(pid => {
    try {
      const argv = readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0');
      if (!(argv.some(arg => arg.endsWith('journalctl')) && argv.includes(`--unit=${loopUnit(repo).replace(/\.service$/, '')}`) && argv.includes('--follow'))) {
        return false;
      }
      return /poll/.test(readFileSync(`/proc/${pid}/wchan`, 'utf8'));
    } catch {
      return false;
    }
  });

// The repository's loop as a unit that prints what the spec writes, so the lines reach the journal tf's mod follows.
// It holds the loop's name, so the mod starts no real loop. The mod follows from the end, so a write waits for it.
export const loopJournal = (repo: string) => {
  const file = path.join(mkdtempSync(path.join(tmpdir(), 'tf-journal-')), 'journal');
  // journald makes the journal file this unit's lines go to on its first line. A journalctl that opened the files
  // before then doesn't see it, so the unit prints one line now, before tf's mod starts following.
  writeFileSync(file, 'spec: stand-in loop\n');
  const unit = loopUnit(repo);
  execFileSync('systemd-run', ['--user', `--unit=${unit}`, 'tail', '-n', '+1', '-f', file], { stdio: 'ignore', env: env() });
  whenDone(() => stopUnit(unit));
  const write = async (line: string) => {
    await vi.waitFor(
      () => {
        if (!following(repo)) {
          throw new Error(`tf's mod does not follow ${unit}'s journal`);
        }
      },
      { timeout: 30_000, interval: 50 },
    );
    appendFileSync(file, `${line}\n`);
  };
  return { write };
};
