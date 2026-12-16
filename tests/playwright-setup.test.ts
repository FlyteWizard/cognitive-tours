import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

test("Playwright configurations can be discovered without test environment variables", () => {
  const env = { ...process.env };
  delete env.PLAYWRIGHT_TEST_DIR;
  delete env.PLAYWRIGHT_TEST_DB;
  delete env.IMPORT_E2E_PROJECT;

  for (const [config, expected] of [
    ["playwright.config.ts", "start-here.spec.ts"],
    ["tests/import-e2e.config.ts", "import-real.e2e.ts"],
  ]) {
    const result = spawnSync(
      process.execPath,
      [
        "node_modules/@playwright/test/cli.js",
        "test",
        "--config",
        config,
        "--list",
      ],
      { env, encoding: "utf8" },
    );
    if (result.error) throw result.error;
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, new RegExp(expected.replaceAll(".", "\\.")));
  }
});
