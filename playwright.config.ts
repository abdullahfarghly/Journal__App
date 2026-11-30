import { defineConfig, devices } from '@playwright/test';

// Browser checks for the reader at phone widths. Runs against the local Worker with the archive edition.
// First time on a new machine: npx playwright install chromium
export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  reporter: 'list',
  // Service workers are off by default so page.route sees every request; the offline test turns them on.
  use: { baseURL: 'http://localhost:8787', trace: 'off', locale: 'ar-EG', serviceWorkers: 'block' },
  projects: [
    { name: 'phone-390', use: { ...devices['Desktop Chrome'], viewport: { width: 390, height: 844 }, hasTouch: true } },
    { name: 'phone-320', use: { ...devices['Desktop Chrome'], viewport: { width: 320, height: 640 }, hasTouch: true } },
  ],
  webServer: {
    command: 'node scripts/reset-local-db.mjs && npm run build && npx wrangler dev --port 8787',
    url: 'http://localhost:8787/api/health',
    reuseExistingServer: true,
    timeout: 120_000,
  },
});
