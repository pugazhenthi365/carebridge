import { defineConfig, devices } from '@playwright/test';
import path from 'node:path';

/**
 * End-to-end tests: real browser -> Vite (web) -> Express API (+ in-process
 * job worker) -> PostgreSQL database `carebridge_e2e`, seeded with demo data.
 *
 *   npx playwright install chromium   # once
 *   npm run test:e2e -w @carebridge/web
 *
 * E2E_DATABASE_URL overrides the database (it is wiped; the name must contain "e2e").
 * PW_CHROMIUM_PATH lets the suite use an already installed Chrome.
 */
const API_PORT = 4100;
const WEB_PORT = 5174;
export const OUTBOX = path.join(import.meta.dirname, 'e2e', '.outbox');
export const E2E_DB = process.env.E2E_DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5432/carebridge_e2e';
const launchOptions = process.env.PW_CHROMIUM_PATH ? { executablePath: process.env.PW_CHROMIUM_PATH, args: ['--no-sandbox'] } : {};

export default defineConfig({
  testDir: './e2e',
  globalSetup: './e2e/global-setup.ts',
  fullyParallel: false,
  workers: 1, // one shared database
  retries: process.env.CI ? 1 : 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  use: {
    baseURL: `http://localhost:${WEB_PORT}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    launchOptions,
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], launchOptions }, testIgnore: /mobile\.spec/ },
    { name: 'mobile', use: { ...devices['Pixel 7'], launchOptions }, testMatch: /mobile\.spec/ },
  ],
  webServer: [
    {
      command: 'npx tsx ../api/src/server.ts',
      url: `http://localhost:${API_PORT}/api/health`,
      reuseExistingServer: false,
      timeout: 60_000,
      env: {
        NODE_ENV: 'test',
        PORT: String(API_PORT),
        DATABASE_URL: E2E_DB,
        WEB_APP_URL: `http://localhost:${WEB_PORT}`,
        MAIL_OUTBOX_DIR: OUTBOX,
        RUN_WORKER_IN_PROCESS: 'true',
        LOG_LEVEL: 'warn',
      },
    },
    {
      // Production build + preview server with the real security headers (CSP etc.).
      command: `npx vite build && npx vite preview --port ${WEB_PORT} --strictPort`,
      url: `http://localhost:${WEB_PORT}`,
      reuseExistingServer: false,
      timeout: 120_000,
      env: { VITE_API_PROXY: `http://localhost:${API_PORT}` },
    },
  ],
});
