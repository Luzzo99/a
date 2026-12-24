import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    // Every file starts its own database.
    testTimeout: 20_000,
    hookTimeout: 60_000,
  },
});
