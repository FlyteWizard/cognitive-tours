import { copyFileSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { spawn, spawnSync } from "node:child_process";

async function main() {
  const root = resolve(__dirname, "..");
  const dir = process.env.PLAYWRIGHT_TEST_DIR;
  if (
    !dir ||
    dirname(dir) !== tmpdir() ||
    !/^cognitive-tours-playwright-[\da-f-]{36}$/.test(basename(dir))
  ) {
    throw new Error("Invalid disposable Playwright test directory.");
  }
  mkdirSync(dir, { mode: 0o700 });
  try {
    const database = join(dir, "test.db");
    copyFileSync(join(root, "prisma", "test.db"), database);
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      NODE_ENV: "development",
      DATABASE_URL: `file:${database}`,
      EDIT_PASSCODE: "",
      SEED_ON_EMPTY: "false",
      NEXT_PUBLIC_PROJECT_NAME: "",
      NEXT_PUBLIC_SITE_COLOR: "",
      NEXT_PUBLIC_SITE_NOTICE: "",
      NEXT_PUBLIC_CANVAS_COLOR: "",
      NEXT_PUBLIC_REPO_URL: "",
      NEXT_PUBLIC_START_HERE_TOUR: "",
      NEXT_TELEMETRY_DISABLED: "1",
    };
    const setup = spawnSync(
      process.execPath,
      [
        "node_modules/prisma/build/index.js",
        "db",
        "push",
        "--accept-data-loss",
      ],
      { cwd: root, env, stdio: "inherit" },
    );
    if (setup.error) throw setup.error;
    if (setup.status !== 0)
      throw new Error(`Test database setup failed (exit ${setup.status}).`);

    const child = spawn(
      process.execPath,
      ["node_modules/next/dist/bin/next", "dev"],
      { cwd: root, env, stdio: "inherit" },
    );
    const stop = () => child.kill("SIGTERM");
    process.on("SIGINT", stop);
    process.on("SIGTERM", stop);
    const result = await new Promise<number>((resolveResult, reject) => {
      child.once("error", reject);
      child.once("exit", (code) => resolveResult(code ?? 1));
    });
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
    if (result !== 0) process.exitCode = result;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
