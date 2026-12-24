import { randomUUID } from 'node:crypto';
import path from 'node:path';

const cwd = process.cwd();
const projects = path.join(process.env.CLAUDE_CONFIG_DIR ?? '', 'projects');

// Where Claude Code keeps the transcripts of the sessions opened in this folder.
const project = path.join(projects, cwd.replace(/[^a-zA-Z0-9]/g, '-'));

let id = randomUUID();

export const session = () => ({ id, cwd, transcriptPath: path.join(project, `${id}.jsonl`) });

export const newSession = () => {
  id = randomUUID();
  return id;
};
