import { defineConfig } from "@playwright/test";

if (
  !process.env.PLAYWRIGHT_TEST_DB ||
  process.env.DATABASE_URL !== `file:${process.env.PLAYWRIGHT_TEST_DB}`
) {
  throw new Error("Run browser tests with npm run test:browser.");
}

export default defineConfig({
  testDir: "./tests",
  testMatch: "**/*.spec.ts",
  outputDir: "./playwright-results",
  workers: 1,
  globalSetup: "./tests/snapshot-positions.ts",
  use: {
    baseURL: "http://localhost:3000",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  webServer: {
    command: "next dev",
    url: "http://localhost:3000",
    reuseExistingServer: false,
    timeout: 120 * 1000,
  },
});
