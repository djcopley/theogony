import { defineWorkspace } from 'vitest/config';

export default defineWorkspace([
  {
    test: {
      name: 'theogony',
      include: ['packages/*/src/**/*.{test,spec}.ts'],
      exclude: ['**/node_modules/**', '**/dist/**', '**/test-live/**'],
    },
  },
]);
