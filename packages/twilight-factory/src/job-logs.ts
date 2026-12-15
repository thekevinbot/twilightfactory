import path from 'node:path';

// Every job log the sync has read, one file each by job id, beside the runs (#3393). Derived from GitHub, so ignored by
// git. Agents' tools read it too, so it names the settings folder rather than load dirsql (#1474).
export const JOB_LOGS_DIR = path.join('.twilightfactory', 'job-logs');
