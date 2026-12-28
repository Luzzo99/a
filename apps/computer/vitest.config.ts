import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    globalSetup: 'tests/support/build.ts',
    // Real programs are started: Git, a shell, a server with its own database.
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
