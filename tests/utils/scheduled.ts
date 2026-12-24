import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { git } from './train-git.ts';

// For warmTrain's `onMain`: commits a folder for each scheduled agent in `agents`, so the git commands are not in a
// test's second.
export const agentsOnMain =
  (agents: Record<string, object>) => (cwd: string) => {
    for (const [name, config] of Object.entries(agents)) {
      const folder = path.join(cwd, 'agents', name);
      mkdirSync(folder, { recursive: true });
      writeFileSync(
        path.join(folder, 'agent.json'),
        JSON.stringify({ name, label: name, ...config }),
      );
      writeFileSync(path.join(folder, 'system.md'), `The ${name} agent.\n`);
    }
    git(cwd, 'add', 'agents');
    git(cwd, 'commit', '-q', '-m', 'agents');
  };
