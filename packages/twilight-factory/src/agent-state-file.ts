import { mkdir, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

let writes = 0;

// Renamed into place: tf's loop, the mod and dirsql all read an agent's state file, and none may find it half written.
export const writeStateFile = async (file: string, state: object) => {
  writes += 1;
  const temp = `${file}.${process.pid}-${writes}`;
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(temp, `${JSON.stringify(state)}\n`);
  await rename(temp, file);
};
