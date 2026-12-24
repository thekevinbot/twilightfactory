import { afterAll } from 'vitest';
import { stopPending } from './when-done.ts';

// A setup file, as one worker runs many spec files and imports each helper only once.
afterAll(stopPending, 60_000);
