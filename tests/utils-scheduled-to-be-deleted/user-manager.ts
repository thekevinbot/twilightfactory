import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, vi } from 'vitest';

// Every clone answers for one repository, so every mod names the same loop unit. Each test gets a systemd user manager
// of its own, beside the container's (tests/docker/entrypoint.sh), so concurrent tests never share a loop. journald
// names a user's units only under a cgroup called user@UID.service, so each sits in a slice of its own.
const slice = () => {
  const uid = process.getuid?.() ?? 0;
  return `/sys/fs/cgroup/user.slice/user-${uid}.slice`;
};

// A cgroup folder goes only once its children have, and holds no files to remove.
const removeCgroup = (dir: string) => {
  const entries = readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isDirectory()) {
      removeCgroup(path.join(dir, entry.name));
    }
  }
  rmdirSync(dir);
};

let manager: { child: ChildProcess; outer: string; runtime: string } | undefined;

// The env that reaches this test's user manager. Pass it to whatever runs systemctl, journalctl or the mod.
export const systemdEnv = (): Record<string, string> => (manager ? { XDG_RUNTIME_DIR: manager.runtime } : {});

beforeEach(async () => {
  if (!existsSync(slice())) {
    return;
  }
  const runtime = mkdtempSync(path.join(tmpdir(), 'tf-user-runtime-'));
  chmodSync(runtime, 0o700);
  const uid = process.getuid?.() ?? 0;
  const outer = path.join(slice(), `user-${uid}-${path.basename(runtime)}.slice`);
  mkdirSync(outer);
  writeFileSync(path.join(outer, 'cgroup.subtree_control'), '+cpu +memory +pids');
  const cgroup = path.join(outer, `user@${uid}.service`);
  mkdirSync(cgroup);
  const env = { ...process.env, XDG_RUNTIME_DIR: runtime };
  const child = spawn('sh', ['-c', `echo $$ > ${cgroup}/cgroup.procs && exec /usr/lib/systemd/systemd --user`], { env, stdio: 'ignore' });
  manager = { child, outer, runtime };
  await vi.waitFor(
    () => {
      const state = spawnSync('systemctl', ['--user', 'is-system-running'], { env, encoding: 'utf8' }).stdout.trim();
      if (state !== 'running' && state !== 'degraded') {
        throw new Error(`the test's systemd user manager is ${state || 'not up'}`);
      }
    },
    { timeout: 10_000, interval: 50 },
  );
});

afterEach(async () => {
  if (manager === undefined) {
    return;
  }
  const { child, outer, runtime } = manager;
  manager = undefined;
  writeFileSync(path.join(outer, 'cgroup.kill'), '1');
  if (child.exitCode === null && child.signalCode === null) {
    await once(child, 'exit');
  }
  await vi.waitFor(() => removeCgroup(outer), { timeout: 5000, interval: 50 }).catch(() => undefined);
  // systemd leaves read-only folders in its runtime dir.
  spawnSync('chmod', ['-R', 'u+rwx', runtime]);
  rmSync(runtime, { recursive: true, force: true });
});
