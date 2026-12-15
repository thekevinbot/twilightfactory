import { type Input, readState } from './current-state.js';
import { mainLabel, type Tone } from './main-label.js';

export interface SystemMain {
  label: string;
  tone?: Tone;
}

// Main's state as the pane shows it (#2408), and the system machine's; a failed read leaves the card without one.
export const mainState = (main: Input | undefined): Promise<{ shown?: SystemMain; state?: string }> =>
  readState(main).then(
    ({ run: _run, ...state }) => ({ shown: mainLabel(state), state: state.state }),
    () => ({}),
  );
