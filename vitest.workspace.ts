import { defineWorkspace } from 'vitest/config';

export default defineWorkspace([
  {
    test: {
      name: 'theogony',
      include: ['packages/*/{src,test}/**/*.{test,spec}.{ts,tsx}'],
      exclude: ['**/node_modules/**', '**/dist/**', '**/test-live/**'],
    },
  },
  {
    test: {
      name: 'live',
      include: ['packages/engine/test-live/**/*.{test,spec}.{ts,tsx}'],
      exclude: ['**/node_modules/**', '**/dist/**'],
    },
  },
]);
