import { defineConfig } from 'vitest/config';

/**
 * The renderer against the fixture's build, which must exist first
 * (`pnpm fixtures:render`, after `pnpm fixtures:build`).
 */
export default defineConfig({
  test: {
    environment: 'node',
    include: ['packages/**/*.dist-test.ts'],
  },
});
