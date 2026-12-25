#!/usr/bin/env node
import { execFileSync, spawnSync } from 'node:child_process';
import { enableCompileCache, flushCompileCache } from 'node:module';
import { homedir } from 'node:os';
import path from 'node:path';
import { setFlagsFromString } from 'node:v8';

const loop = process.argv[2] === 'run';

// Static imports compile before this module's body runs, so the rest of tf loads after the cache is on.
// Not Node's default under the shared tmpdir: a directory there made by another user is not writable.
// The loop has its own: V8 refuses code compiled under other flags than the one the loop sets below.
const cache = path.join(process.env.XDG_CACHE_HOME || path.join(homedir(), '.cache'), 'twilightfactory');
enableCompileCache(path.join(cache, loop ? 'compile-cache-loop' : 'compile-cache'));
// Node writes the cache as a process exits, and the loop, the sync and the review server only ever end by a signal.
for (const after of [500, 5000]) {
  setTimeout(flushCompileCache, after).unref();
}

// An after_pull that failed partway leaves tf's packages half rebuilt, and the loop would crash on every start
// before it could pull or build again (#1176). So a loop that crashes, loading its code or on a tick, rebuilds first.
const rebuild = async () => {
  const command = (await import('./config.js').then(({ loadConfig }) => loadConfig(process.cwd())).catch(() => undefined))?.after_pull;
  if (!command) {
    return;
  }
  process.stderr.write(`tf: crashed; running after_pull: ${command}\n`);
  const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
  // The mod reads the loop's stdout for its lines, so the build's output goes to stderr.
  spawnSync('sh', ['-c', command], { cwd: root, stdio: ['ignore', 2, 2] });
};

let crashed = false;
const crash = async (error: unknown) => {
  if (crashed) {
    return;
  }
  crashed = true;
  process.stderr.write(`${error instanceof Error ? error.stack : String(error)}\n`);
  await rebuild().catch(() => undefined);
  await import('./leave.js').then(({ leave }) => leave(1)).catch(() => undefined);
  // biome-ignore lint/nursery/noProcessExit: a half-built tf may have no such file, and a crashed loop must still exit.
  process.exit(1);
};

if (loop) {
  // Under the loop's churn V8 grows its young generation toward 128 MB, and its RSS from 110 MB to 220 MB with 24 MB
  // live, at a time that varies from run to run (#2373). Kept at its first size, the young generation costs no more.
  setFlagsFromString('--semi-space-growth-factor=1');
  (await import('./run-file.js')).runFilesFromShell();
  process.on('uncaughtException', error => void crash(error));
  process.on('unhandledRejection', error => void crash(error));
}

// A command names its loop's socket by the repository, from a git call; started here, it runs while tf loads (#3679).
if (process.argv[2] && !process.argv[2].startsWith('-')) {
  (await import('./github-repo.js')).githubRepo(process.cwd()).catch(() => undefined);
}

try {
  // The mod's and agents' frequent reads skip commander and tf's other commands, about a third of their start (#3679).
  const quick = loop ? undefined : (await import('./loop-commands.js')).quickCommand(process.argv.slice(2));
  await (quick ? quick() : import('./main.js'));
} catch (error) {
  if (loop) {
    await crash(error);
  } else if (error instanceof (await import('./told.js')).Told) {
    process.stderr.write(`tf: ${error.message}\n`);
    process.exitCode = 1;
  } else {
    throw error;
  }
}
