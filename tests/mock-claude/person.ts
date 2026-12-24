import { AsyncLocalStorage } from 'node:async_hooks';

// Whether the person's own input led here. A pane opens in a narrow terminal only when they asked for it.
const context = new AsyncLocalStorage<boolean>();

export const byPerson = <T>(act: () => T) => context.run(true, act);

// A timer the mod set is not the person, whoever led to it.
export const byTimer = <T>(act: () => T) => context.run(false, act);

export const isPerson = () => context.getStore() === true;
