import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'test-e2e',
  outputDir: 'test-results/playwright',
  forbidOnly: Boolean(process.env.CI),
  workers: 2,
  reporter: 'list',
  use: { viewport: { width: 1280, height: 900 }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', colorScheme: 'dark' },
  projects: [
    { name: 'chromium', use: { browserName: 'chromium' } },
    { name: 'firefox', use: { browserName: 'firefox' } },
    { name: 'webkit', use: { browserName: 'webkit' } },
  ],
});
