import { spawnSync } from 'node:child_process';
import {
  cpSync,
  mkdtempSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));

// Nothing signs, whatever this machine's git config says.
const env = {
  ...process.env,
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
};

const run = (cwd: string, command: string, ...args: string[]) => {
  const { status, stdout, stderr } = spawnSync(command, args, {
    cwd,
    env,
    encoding: 'utf8',
  });
  return { status, stdout, output: `${stdout}${stderr}` };
};

const must = (cwd: string, command: string, ...args: string[]) => {
  const { status, stdout, output } = run(cwd, command, ...args);
  if (status !== 0) {
    throw new Error(`${command} ${args.join(' ')}: ${output}`);
  }
  return stdout.trim();
};

const IDENTITY = ['-c', 'user.name=t', '-c', 'user.email=t@t'];

// A clone on main with this repository's lefthook.yml, its scripts and its Biome config, its hooks set up as `just install` sets them up,
// and one unsigned commit already on its bare origin.
export const hookedClone = () => {
  const base = mkdtempSync(path.join(tmpdir(), 'tf-hooks-'));
  const cwd = path.join(base, 'work');
  must(base, 'git', 'init', '-q', '--bare', '-b', 'main', 'origin.git');
  must(base, 'git', 'clone', '-q', 'origin.git', cwd);
  const write = (file: string, text: string) =>
    writeFileSync(path.join(cwd, file), text);
  const install = () => {
    must(cwd, 'node_modules/.bin/lefthook', 'install', '--force');
    must(cwd, 'bash', '.lefthook/install-pre-push.sh');
  };
  for (const file of ['.lefthook', 'lefthook.yml', 'biome.jsonc', 'lint']) {
    cpSync(path.join(root, file), path.join(cwd, file), { recursive: true });
  }
  symlinkSync(path.join(root, 'node_modules'), path.join(cwd, 'node_modules'));
  write('.gitignore', 'node_modules\n');
  // The hook runs `pnpm run typecheck` too, which has nothing to check here.
  write('package.json', '{ "scripts": { "typecheck": "true" } }\n');
  must(cwd, 'git', 'add', '.');
  must(cwd, 'git', ...IDENTITY, 'commit', '-q', '-m', 'main');
  must(cwd, 'git', 'push', '-q', 'origin', 'main');
  install();
  return {
    cwd,
    write,
    install,
    read: (file: string) => readFileSync(path.join(cwd, file), 'utf8'),
    // Both run the hooks. `tryGit` gives the exit status and all output, and `git` throws unless it is 0.
    tryGit: (...args: string[]) => run(cwd, 'git', ...IDENTITY, ...args),
    git: (...args: string[]) => must(cwd, 'git', ...IDENTITY, ...args),
  };
};
