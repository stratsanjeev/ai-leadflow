import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    // The mocked integration tests must not touch the real DB.
    clearMocks: true,
  },
});
