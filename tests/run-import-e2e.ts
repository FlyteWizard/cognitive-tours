import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawn, spawnSync } from "node:child_process";

async function main() {
  const root = resolve(__dirname, "..");
  const project = mkdtempSync(join(tmpdir(), "cognitive-tours-import-e2e-"));
  try {
    for (const name of [
      "app",
      "public",
      "next.config.ts",
      "tsconfig.json",
      "postcss.config.mjs",
      "package.json",
    ]) {
      cpSync(join(root, name), join(project, name), { recursive: true });
    }
    mkdirSync(join(project, "backups"));
    cpSync(
      join(root, "backups", "demo-canonical.json"),
      join(project, "backups", "demo-canonical.json"),
    );
    cpSync(
      join(root, "backups", "demo-flask.json"),
      join(project, "backups", "demo-flask.json"),
    );
    symlinkSync(
      join(root, "node_modules"),
      join(project, "node_modules"),
      "dir",
    );

    const env: NodeJS.ProcessEnv = {
      ...process.env,
      IMPORT_E2E_PROJECT: project,
      DATABASE_URL: `file:${join(project, "import-test.db")}`,
      NODE_ENV: "development",
      SEED_ON_EMPTY: "false",
      EDIT_PASSCODE: "",
      NEXT_TELEMETRY_DISABLED: "1",
    };
    const migration = spawnSync(
      process.execPath,
      ["node_modules/prisma/build/index.js", "migrate", "deploy"],
      {
        cwd: root,
        env,
        stdio: "inherit",
      },
    );
    if (migration.error) throw migration.error;
    if (migration.status !== 0)
      throw new Error(
        `Test database migration failed (exit ${migration.status}).`,
      );

    const manual = process.argv.includes("--manual");
    const args = manual
      ? [
          "node_modules/next/dist/bin/next",
          "dev",
          "--webpack",
          "--hostname",
          "127.0.0.1",
          "--port",
          "3101",
        ]
      : [
          "node_modules/@playwright/test/cli.js",
          "test",
          "--config",
          "tests/import-e2e.config.ts",
        ];
    if (manual)
      console.log(
        "Isolated import test: http://127.0.0.1:3101 (Ctrl-C to stop and discard its database).",
      );
    const child = spawn(process.execPath, args, {
      cwd: manual ? project : root,
      env,
      stdio: "inherit",
    });
    const stop = () => child.kill("SIGTERM");
    process.on("SIGINT", stop);
    process.on("SIGTERM", stop);
    const result = await new Promise<number>((resolveResult, reject) => {
      child.once("error", reject);
      child.once("exit", (code, signal) =>
        resolveResult(code ?? (manual && signal ? 0 : 1)),
      );
    });
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
    if (result !== 0) process.exitCode = result;
  } finally {
    rmSync(project, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
