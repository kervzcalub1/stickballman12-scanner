// Pure unit tests only (no server, no database): `npx playwright test -c playwright.pure.config.js`.
// The full suite (playwright.config.js) runs these too.
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  testMatch: ['ocr-normalize.spec.js', 'buycart-csv.spec.js', 'recount-help.spec.js', 'restock-gallery-pure.spec.js', 'sg-daily-pure.spec.js'],
  reporter: 'list',
  workers: 1,
});
