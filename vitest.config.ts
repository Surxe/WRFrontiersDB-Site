import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    globals: true,
    include: ['tests/**/*.ts', 'tests/**/*.js'],
    // fixtures/: helper modules the tests import, not tests.
    exclude: [
      'tests/**/fixtures/**',
      ...(process.env.HEAVY_TESTS ? [] : ['tests/**/*.heavy.ts']),
    ],
    testTimeout: process.env.HEAVY_TESTS ? 30000 : 5000,
    hookTimeout: process.env.HEAVY_TESTS ? 35000 : 10000,
  },
});
