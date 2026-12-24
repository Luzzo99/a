import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['**/*.test.ts'],
    testTimeout: 40_000,
    hookTimeout: 60_000,
    // A browser or a phone needs its time, above all on a busy computer.
    expect: { poll: { timeout: 15_000 } },
  },
});
