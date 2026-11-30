const { defineConfig } = require('@playwright/test');
module.exports = defineConfig({
  testDir: './tests',
  testMatch: 'desktop.spec.cjs',
  workers: 1,
  // Hosted CI machines are slower, and the 'github' reporter turns failures into annotations on the run.
  timeout: process.env.CI ? 90000 : 45000,
  reporter: process.env.GITHUB_ACTIONS ? [['list'], ['github']] : 'list',
  use: { trace: 'retain-on-failure' },
});
