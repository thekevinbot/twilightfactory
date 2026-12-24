import { AGENTS } from './agents.js';
import { ISSUES } from './issues.js';
import { PULL_REQUESTS } from './pull-requests.js';
import { RUNS } from './runs.js';
import { SETTINGS } from './settings.js';
import { STATUSES } from './statuses.js';
import type { Table } from './table.js';
import { TRAINS } from './trains.js';

// tf's data as SQL. The loop parses each table's files in-process (#1214); dirsql's CLI runs table-rows.ts for them.
export const TABLES: Table[] = [...SETTINGS, ...AGENTS, ...TRAINS, ...PULL_REQUESTS, ...RUNS, ...ISSUES, ...STATUSES];
