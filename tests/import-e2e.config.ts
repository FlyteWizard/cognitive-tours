import { defineConfig } from "@playwright/test";
import { resolve } from "node:path";

const project = process.env.IMPORT_E2E_PROJECT;

export default defineConfig({
  testDir: ".",
  testMatch: ["import-real.e2e.ts", "import-map.spec.ts"],
  outputDir: resolve(__dirname, "../playwright-import-results"),
  workers: 1,
  use: {
    baseURL: "http://127.0.0.1:3101",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  webServer: {
    command: project
      ? "node node_modules/next/dist/bin/next dev --webpack --hostname 127.0.0.1 --port 3101"
      : "node -e \"throw new Error('Run import tests with npm run test:import-e2e.')\"",
    cwd: project ?? resolve(__dirname, ".."),
    url: "http://127.0.0.1:3101",
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
