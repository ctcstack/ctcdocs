/**
 * The store suite (ADR-053): the fixture's store build served by the store
 * site Worker over a local bucket the real publisher fills, signed in as
 * each made-up reader. Platform CI only; no project runs it.
 */
import { fileURLToPath } from 'node:url';

import { defineConfig, devices } from '@playwright/test';

import { PORT } from './suite.ts';

export default defineConfig({
  testDir: '.',
  testMatch: 'store.spec.ts',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  ...(process.env.CI ? { workers: 1 } : {}),
  reporter: process.env.CI ? 'github' : 'list',
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    screenshot: 'off',
    trace: 'off',
    video: 'off',
  },
  webServer: {
    command: `${JSON.stringify(process.execPath)} ${JSON.stringify(
      fileURLToPath(new URL('./serve.mjs', import.meta.url)),
    )}`,
    // The publish runs first; the site answers once it is done.
    timeout: 300_000,
    reuseExistingServer: false,
    url: `http://127.0.0.1:${PORT}/`,
    stdout: 'pipe',
    stderr: 'pipe',
  },
});
