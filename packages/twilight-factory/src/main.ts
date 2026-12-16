import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Argument, Command } from 'commander';
import { registerStopProcesses } from './stop-processes-command.js';
import { registerThroughput } from './throughput-command.js';
import { registerStateCommands } from './state-commands.js';

const require = createRequire(import.meta.url);
const { version, description } = require('../package.json') as { version: string; description: string };

const program = new Command('tf').description(description).version(version);

program
  .command('context')
  .description('print what twilight factory is, how it works and the rules agents follow')
  .action(() => {
    process.stdout.write(readFileSync(new URL('../docs/context.md', import.meta.url), 'utf8'));
  });

registerStateCommands(program);

program
  .command('set')
  .description("set one of this checkout's settings in .twilightfactory/state.json")
  .argument('<key>')
  .argument('<value>', 'read as JSON, else taken as text')
  .action(async (key: string, value: string) => {
    const [{ parseValue }, { loopSetSetting }] = await Promise.all([import('./setting-value.js'), import('./loop-asks.js')]);
    await loopSetSetting(process.cwd(), key, parseValue(value));
  });

registerThroughput(program);
registerStopProcesses(program);

program
  .command('review-server')
  .description("print the URL of this checkout's review site, starting its Vite server unless one runs")
  .action(async () => (await import('./review-server.js')).reviewServer(process.cwd()));

program
  .command('prompt')
  .description('print the task of the agent a start request asks for, changing nothing')
  .addArgument(new Argument('<kind>').choices(['issue', 'pr', 'agent']))
  .argument('<target>', "the issue or pull request's number, or a scheduled agent's folder in agents/")
  .action(async (kind: 'issue' | 'pr' | 'agent', target: string) => {
    const [{ loopAgentPrompt, loopPrompt }, { printMissing, targetNumber }] = await Promise.all([import('./loop-asks.js'), import('./missing.js')]);
    try {
      process.stdout.write(
        kind === 'agent'
          ? await loopAgentPrompt(process.cwd(), target)
          : await loopPrompt(process.cwd(), kind, targetNumber(kind === 'pr' ? 'pull request' : 'issue', target)),
      );
    } catch (error) {
      printMissing(error);
    }
  });

program
  .command('transcripts')
  .description("print when each subagent's transcript in a Claude Code project folder was last written, then each new write")
  .argument('<project>', 'the project folder, which holds one folder per session')
  .action(async (project: string) => {
    const { followTranscripts } = await import('./transcripts.js');
    await followTranscripts(project, row => process.stdout.write(`${JSON.stringify(row)}\n`));
  });

program
  .command('session-chat')
  .description("print each message the review site's chat sends into this Claude Code session, one JSON line each")
  .requiredOption('--session <pid>', 'the Claude Code process the mod runs in')
  .requiredOption('--transcript <path>', "the session's transcript")
  .action(async ({ session, transcript }: { session: string; transcript: string }) => {
    const { relayChat } = await import('./session-chat-relay.js');
    await relayChat(process.cwd(), session, transcript, line => process.stdout.write(`${line}\n`));
  });

program
  .command('close <issue> [pullRequests...]')
  .description('close an issue and the open pull requests that close it')
  .action(async (issue: string, pullRequests: string[]) => {
    const { closeIssue } = await import('./close.js');
    try {
      await closeIssue(process.cwd(), Number(issue), pullRequests.map(Number));
    } catch (error) {
      process.stderr.write(`tf: couldn't close #${issue}: ${error instanceof Error ? error.message : String(error)}\n`);
      process.exitCode = 1;
    }
  });

program
  .command('fork <pullRequest>')
  .description('start a fix train with only this pull request, built on main, and take it off the regular train')
  .action(async (pullRequest: string) => {
    const [{ askLoop }, { githubRepo }] = await Promise.all([import('./loop-socket.js'), import('./github-repo.js')]);
    try {
      const answer = await askLoop(await githubRepo(process.cwd()), 'POST', `/fork?${new URLSearchParams({ number: pullRequest })}`).catch(() => {
        throw new Error("tf's loop did not answer: start it with `tf run`");
      });
      if (answer.status !== 200) {
        throw new Error(String(answer.body.error));
      }
    } catch (error) {
      process.stderr.write(`tf: couldn't fork #${pullRequest}: ${error instanceof Error ? error.message : String(error)}\n`);
      process.exitCode = 1;
    }
  });

program
  .command('claim <issue>')
  .description('add claim to an issue, so tf starts its agents')
  .option('--started', 'its agent is already running, so tf starts no other')
  .action(async (issue: string, { started }: { started?: boolean }) => {
    try {
      await (await import('./loop-asks.js')).loopClaim(process.cwd(), Number(issue), started === true);
    } catch (error) {
      process.stderr.write(`tf: couldn't claim #${issue}: ${error instanceof Error ? error.message : String(error)}\n`);
      process.exitCode = 1;
    }
  });

program
  .command('test')
  .description("run specs on GitHub Actions at this checkout's HEAD, print what failed, and exit 1 if anything did")
  .argument('<args...>', "spec files, or vitest's -t and a test name, as `just test` takes them")
  .allowUnknownOption()
  .action(async (args: string[]) => {
    const [{ askLoop }, { githubRepo }, { testReport, testWithoutLoop }, { execFileSync }] = await Promise.all([
      import('./loop-socket.js'),
      import('./github-repo.js'),
      import('./test-run.js'),
      import('node:child_process'),
    ]);
    const sha = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    const query = new URLSearchParams({ sha, args: JSON.stringify(args) });
    const answer = await askLoop(await githubRepo(process.cwd()), 'POST', `/test?${query}`).catch(() => undefined);
    let result: { conclusion: string; url: string; failures: string[] };
    // No loop, or one started before it served POST /test (#1873): run it here.
    if (!answer || answer.status === 404) {
      try {
        result = await testWithoutLoop(process.cwd(), sha, args);
      } catch (error) {
        process.stderr.write(`tf: couldn't test: ${error instanceof Error ? error.message : String(error)}\n`);
        process.exitCode = 2;
        return;
      }
    } else if (answer.status === 200) {
      result = answer.body as unknown as typeof result;
    } else {
      process.stderr.write(`tf: couldn't test: ${String(answer.body.error)}\n`);
      process.exitCode = 2;
      return;
    }
    process.stdout.write(`${testReport(result)}\n`);
    process.exitCode = result.conclusion === 'success' ? 0 : 1;
  });

program
  .command('status')
  .description('print the state of main, the open issues, the pull requests and the recent runs, changing nothing')
  .action(async () => {
    const { loopReport } = await import('./loop-asks.js');
    process.stdout.write(`${(await loopReport(process.cwd())).join('\n')}\n`);
  });

program
  .command('dispatch')
  .description("start a tests run on main, as tf's own runs start")
  .addArgument(new Argument('<kind>').choices(['plain', 'measured']))
  .action(async (kind: 'plain' | 'measured') => {
    const { dispatch } = await import('./state.js');
    await dispatch(process.cwd(), kind);
  });

program
  .command('active')
  .description("print the Claude Code session tf's loop lets write in this repository, changing nothing")
  .requiredOption('--json', 'as JSON')
  .action(async () => (await import('./loop-commands.js')).printActive());

program
  .command('write <action>')
  .description("ask tf's loop whether this Claude Code session may make a write, like starting an agent")
  .requiredOption('--session <pid>', 'the Claude Code process asking')
  .action(async (action: string, { session }: { session: string }) => (await import('./loop-commands.js')).askWrite(action, session));

program
  .command('sync')
  .description("read GitHub into .twilightfactory/, which tf's loop reads")
  .action(async () => (await import('./sync.js')).sync(process.cwd()));

program
  .command('run')
  .description("run tf's loop with no screen, printing what it does")
  .option('--ticks', 'also print tick: <machine> <n> each time a machine finishes a tick, watching: lines and settled: lines, for specs to wait on')
  .option('--pane', "wait for the mod's pane to read before loading the machines, so it draws first")
  .action(async ({ ticks, pane }: { ticks?: boolean; pane?: boolean }) => (await import('./run.js')).run(process.cwd(), { ticks, pane }));

// The mod starts tf's loop when Claude Code opens (#545).
// Installed in local scope, read in place from its folder, so a session resumed outside tf keeps it (#872).
program.action(() => {
  const mod = fileURLToPath(new URL('../mod', import.meta.url));
  const pkg = path.dirname(mod);
  const install = [
    ['plugin', 'marketplace', 'add', pkg, '--scope', 'local'],
    ['plugin', 'install', 'tf@twilight-factory', '--scope', 'local'],
  ].every(args => spawnSync('claude', args, { stdio: 'ignore' }).status === 0);
  if (!install) {
    process.stderr.write("tf: couldn't install the mod for this repo; it loads for this session only.\n");
  }
  const claude = spawnSync('claude', install ? [] : ['--plugin-dir', mod], { stdio: 'inherit' });
  if (claude.error) {
    process.stderr.write(`tf: couldn't start claude: ${claude.error.message}. Install Claude Code.\n`);
    process.exitCode = 1;
    return;
  }
  process.exitCode = claude.status ?? 1;
});

await program.parseAsync();
