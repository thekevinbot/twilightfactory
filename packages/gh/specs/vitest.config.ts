import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['packages/gh/specs/**/*.test.ts'],
    globalSetup: ['packages/gh/specs/warm.ts'],
    // Each test reads WireMock and writes files; nothing in it should take long.
    testTimeout: 400,
    hookTimeout: 400,
  },
});
