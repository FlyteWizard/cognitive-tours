import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const script = resolve("scripts/setup-local.mjs");
const nextEnv = resolve("node_modules/@next/env");

function runSetup(dir: string, input: string) {
  const env = { ...process.env };
  delete env.NEXT_PUBLIC_PROJECT_NAME;
  return spawnSync(process.execPath, [script], {
    cwd: dir,
    env,
    input,
    encoding: "utf8",
  });
}

function loadProjectName(dir: string) {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    TEAM: "not-the-project-name",
  };
  delete env.NEXT_PUBLIC_PROJECT_NAME;
  const result = spawnSync(
    process.execPath,
    [
      "-e",
      "require(process.argv[1]).loadEnvConfig(process.argv[2], true); console.log(process.env.NEXT_PUBLIC_PROJECT_NAME)",
      nextEnv,
      dir,
    ],
    { env, encoding: "utf8" },
  );
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

function withDirectory(run: (dir: string) => void) {
  const dir = mkdtempSync(join(tmpdir(), "cognitive-tours-setup-"));
  try {
    writeFileSync(
      join(dir, ".env.example"),
      'DATABASE_URL="file:./prisma/dev.db"\n',
    );
    run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("local setup creates local configuration and preserves special project names", () => {
  withDirectory((dir) => {
    const name = "Acme's $TEAM #1";
    const result = runSetup(dir, `${name}\n`);
    assert.equal(result.status, 0, result.stderr);
    const contents = readFileSync(join(dir, ".env"), "utf8");
    assert.match(contents, /^DATABASE_URL="file:\.\/prisma\/dev\.db"/);
    assert.equal(loadProjectName(dir), name);
  });
});

test("local setup preserves existing values and updates only its own block", () => {
  withDirectory((dir) => {
    const original =
      'DATABASE_URL="file:./existing.db"\nOTHER_VALUE="kept"\nNEXT_PUBLIC_PROJECT_NAME=Old\n';
    writeFileSync(join(dir, ".env"), original);
    assert.equal(runSetup(dir, "First\n").status, 0);
    const first = readFileSync(join(dir, ".env"), "utf8");
    writeFileSync(join(dir, ".env"), `${first}ANOTHER_VALUE=kept\n`);
    assert.equal(runSetup(dir, "Second\n").status, 0);
    const updated = readFileSync(join(dir, ".env"), "utf8");
    assert.ok(updated.startsWith(original));
    assert.equal(
      updated.match(/BEGIN Cognitive Tours local project name/g)?.length,
      1,
    );
    assert.match(updated, /ANOTHER_VALUE=kept/);
    assert.match(updated, /NEXT_PUBLIC_PROJECT_NAME='Second'/);
    assert.equal(loadProjectName(dir), "Second");
    assert.equal(runSetup(dir, "\n").status, 0);
    assert.equal(readFileSync(join(dir, ".env"), "utf8"), updated);
  });
});

test("local setup stops without changing an invalid managed block or on EOF", () => {
  withDirectory((dir) => {
    const original =
      "# BEGIN Cognitive Tours local project name\nunexpected\n# END Cognitive Tours local project name\n";
    writeFileSync(join(dir, ".env"), original);
    const invalid = runSetup(dir, "New name\n");
    assert.notEqual(invalid.status, 0);
    assert.match(invalid.stderr, /malformed/);
    assert.equal(readFileSync(join(dir, ".env"), "utf8"), original);
    const eof = runSetup(dir, "");
    assert.notEqual(eof.status, 0);
    assert.equal(readFileSync(join(dir, ".env"), "utf8"), original);
  });
});

test("local setup reports higher-priority project-name settings", () => {
  withDirectory((dir) => {
    writeFileSync(
      join(dir, ".env.local"),
      "NEXT_PUBLIC_PROJECT_NAME=Override\n",
    );
    const result = runSetup(dir, "New name\n");
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /\.env\.local takes precedence/);
  });
});
