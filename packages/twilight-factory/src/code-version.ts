import { readFileSync, statSync } from 'node:fs';

// Every file of a build has its content in its name, and cli.js names them all, directly or through one another. So
// cli.js differs between two builds whenever any of tf's code does, a package it links included (#464).
const CLI = new URL('cli.js', import.meta.url);

// Undefined while a build has removed it.
const readBuild = (): { version: string; changed: number } | undefined => {
  try {
    const version = readFileSync(CLI, 'utf8');
    // Dated after it is read: a build written in between then counts as written since (#3396).
    return { version, changed: statSync(CLI).ctimeMs };
  } catch {
    return undefined;
  }
};

const SECOND = 1000;
// Checks in a row that must read the same new build: a rebuild writes for a while, so a build counts once it holds still.
const STILL = 3;

// Any rebuild, not only after_pull's: a local build to preview a change reloads too (#501).
export const watchCode = (onChange: () => void) => {
  const start = readBuild();
  // tf may have started from a file written since it did or from the one before, so that build counts as other code.
  const loaded = start && start.changed <= performance.timeOrigin ? start.version : undefined;
  let last: string | undefined;
  let still = 0;
  setInterval(() => {
    const now = readBuild()?.version;
    still = now !== undefined && now === last ? still + 1 : 1;
    last = now;
    if (now === undefined || now === loaded || still < STILL) {
      return;
    }
    onChange();
  }, SECOND).unref();
};
