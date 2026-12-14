#!/usr/bin/env bash
# Gives the host user a systemd user manager of its own, so the mod starts tf's loop with real systemd-run and
# systemctl inside the container, never on the host's.
set -euo pipefail
uid=${HOST_UID:?} gid=${HOST_GID:?}
existing=$(getent passwd "$uid" | cut -d: -f1 || true)
[ -n "$existing" ] && userdel "$existing"
getent group "$gid" >/dev/null || groupadd -g "$gid" tests
useradd -u "$uid" -g "$gid" -G systemd-journal -d "$HOME" -M tests
export XDG_RUNTIME_DIR=/run/user/$uid
mkdir -p "$XDG_RUNTIME_DIR" /run/systemd/system "$HOME"
chown "$uid:$gid" "$XDG_RUNTIME_DIR" "$HOME"
chmod 700 "$XDG_RUNTIME_DIR"
# cgroup v2 allows no processes in a cgroup that hands controllers to children, so everything, init included, starts
# outside the root.
mkdir /sys/fs/cgroup/init
echo 1 > /sys/fs/cgroup/init/cgroup.procs
echo $$ > /sys/fs/cgroup/init/cgroup.procs
# The mod follows the loop with journalctl --user, which reads only a per-user journal file: journald writes one
# only to persistent storage, so it flushes there at start.
mkdir -p /var/log/journal
chgrp systemd-journal /var/log/journal
chmod 2755 /var/log/journal
/usr/lib/systemd/systemd-journald >/tmp/systemd-journald.log 2>&1 &
until [ -S /run/systemd/journal/stdout ]; do
  sleep 0.1
done
journalctl --flush
# journald names a user's units from systemd's own cgroup layout, so the manager gets that path.
manager=/sys/fs/cgroup/user.slice/user-$uid.slice/user@$uid.service
mkdir -p "$manager"
for cgroup in /sys/fs/cgroup /sys/fs/cgroup/user.slice /sys/fs/cgroup/user.slice/user-$uid.slice; do
  echo '+cpu +memory +pids' > "$cgroup/cgroup.subtree_control"
done
chown -R "$uid:$gid" "$manager"
# Each test starts a user manager of its own beside this one (tests/utils/user-manager.ts).
chown "$uid:$gid" "/sys/fs/cgroup/user.slice/user-$uid.slice" "/sys/fs/cgroup/user.slice/user-$uid.slice/cgroup.procs"
echo $$ > "$manager/cgroup.procs"
drop=(setpriv --reuid="$uid" --regid="$gid" --init-groups --)
"${drop[@]}" /usr/lib/systemd/systemd --user >/tmp/systemd-user.log 2>&1 &
until "${drop[@]}" systemctl --user is-system-running >/dev/null 2>&1; do
  sleep 0.1
done
# journalctl --user --follow exits at once while the user has no journal file, and journald makes one on their first line.
echo 'tests: up' | "${drop[@]}" systemd-cat -t tests
until "${drop[@]}" journalctl --user -n 0 >/dev/null 2>&1; do
  sleep 0.1
done
exec "${drop[@]}" "$@"
