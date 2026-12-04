import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.spec.ts'],
    // A worker thread has a deeper stack than a child process, and parsing very deeply nested markdown needs it.
    pool: 'threads',
  },
});
