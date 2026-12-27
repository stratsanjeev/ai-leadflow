import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/*.test.ts', 'tests/express.test.js'],
    fileParallelism: false,
    testTimeout: 25000,
    hookTimeout: 30000,
  },
});
