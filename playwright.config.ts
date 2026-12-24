import { defineConfig } from "@playwright/test";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

const testDir = join(tmpdir(), `cognitive-tours-playwright-${randomUUID()}`);

export default defineConfig({
  testDir: "./tests",
  testMatch: "**/*.spec.ts",
  outputDir: "./playwright-results",
  workers: 1,
  metadata: { testDir },
  globalSetup: "./tests/snapshot-positions.ts",
  use: {
    baseURL: "http://localhost:3000",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  webServer: {
    command: "tsx tests/run-playwright.ts",
    env: { PLAYWRIGHT_TEST_DIR: testDir },
    url: "http://localhost:3000",
    reuseExistingServer: false,
    gracefulShutdown: { signal: "SIGTERM", timeout: 10000 },
    timeout: 120 * 1000,
  },
});
