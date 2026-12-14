import { spawn } from 'node:child_process';
import path from 'node:path';
import { served } from './serve.ts';

// `pnpm run build` builds the docs before the specs run, so this only serves that build.
export const serveDocs = () =>
  served(
    spawn('vite', ['preview', '--outDir', '.vitepress/dist', '--port', '0'], {
      cwd: path.join(import.meta.dirname, '../../packages/docs'),
    }),
    'vite preview',
  );
