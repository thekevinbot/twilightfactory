import { chmod, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

// A stand-in for the gh CLI's Event Streams: `subscription create` answers one subscription, and `listen` prints each
// line appended to `<dir>/events-<number>` as it arrives. A shell script, since a node one takes too long to start.
export const fakeGh = async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'gh-cli-'));
  const bin = path.join(dir, 'gh');
  await writeFile(
    bin,
    `#!/bin/sh
dir=${JSON.stringify(dir)}
echo "$*" >> "$dir/calls"
case "$1 $2 $3" in
  'event subscription create') echo "{\\"id\\":\\"sub-\${5##*/}\\",\\"expiresAt\\":\\"2099-01-01T00:00:00Z\\"}" ;;
  'event listen '*) touch "$dir/events-\${4#sub-}"; exec tail -s 0.01 -n +1 -f "$dir/events-\${4#sub-}" ;;
esac
`,
  );
  await chmod(bin, 0o755);
  return {
    bin,
    calls: async () => (await readFile(path.join(dir, 'calls'), 'utf8').catch(() => '')).split('\n').filter(Boolean),
    emit: (number: number, type: string) => writeFile(path.join(dir, `events-${number}`), `${JSON.stringify({ type, data: {} })}\n`, { flag: 'a' }),
  };
};
