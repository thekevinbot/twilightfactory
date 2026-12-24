import type { Events } from './gh-events.js';
import type { RunJob } from './jobs.js';
import type { TestsProgress } from './progress.js';
import type { Run } from './runs.js';

export interface TrainRun {
  run: Run;
  // Each running one's `step` is the step it is in.
  jobs: RunJob[];
  progress?: TestsProgress | undefined;
  // How long a recent green train run took, the median of the last few, for an estimate of time left (#2725).
  typicalMs?: number | undefined;
}

export interface TrainActivity {
  // A running train run's latest jobs and progress, or undefined while no event has named it.
  of: (runId: number) => TrainRun | undefined;
  stop: () => void;
}

// What each running train run is doing, as last read (#2595).
export const trainActivity = (events: Events, onChange: () => void = () => undefined): TrainActivity => {
  const known = new Map<number, TrainRun>();
  const stop = events.on('train_run.activity', ({ data }) => {
    if (data.run.status === 'completed') {
      known.delete(data.run.id);
    } else {
      known.set(data.run.id, data);
    }
    onChange();
  });
  return { of: runId => known.get(runId), stop };
};
