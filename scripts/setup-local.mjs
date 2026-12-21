import { randomUUID } from "node:crypto";
import { lstat, open, readFile, rename, unlink } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { parseEnv } from "node:util";

const begin = "# BEGIN Cognitive Tours local project name";
const end = "# END Cognitive Tours local project name";
const key = "NEXT_PUBLIC_PROJECT_NAME";
const envPath = join(process.cwd(), ".env");

async function readOptional(path) {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

function projectNameValue(name) {
  if (/[\u0000-\u001f\u007f\\]/.test(name)) {
    throw new Error(
      "Project names cannot contain control characters or backslashes.",
    );
  }
  const quote = ["'", '"', "`"].find((character) => !name.includes(character));
  if (!quote) {
    throw new Error("Project names cannot contain all three quote styles.");
  }
  return `${quote}${name.replaceAll("$", "\\$")}${quote}`;
}

function withoutManagedBlock(contents) {
  const starts = [...contents.matchAll(new RegExp(`^${begin}\\r?$`, "gm"))];
  const ends = [...contents.matchAll(new RegExp(`^${end}\\r?$`, "gm"))];
  if (starts.length === 0 && ends.length === 0) return contents;
  const start = starts[0]?.index;
  const endIndex = ends[0]?.index;
  if (
    starts.length !== 1 ||
    ends.length !== 1 ||
    start === undefined ||
    endIndex === undefined ||
    endIndex < start ||
    contents[endIndex - 1] !== "\n"
  ) {
    throw new Error(
      "The managed project-name block in .env is malformed. Correct it before running setup.",
    );
  }
  const lines = contents.slice(start, endIndex + end.length).split(/\r?\n/);
  if (lines.length !== 3 || !lines[1].startsWith(`${key}=`)) {
    throw new Error(
      "The managed project-name block in .env is malformed. Correct it before running setup.",
    );
  }
  const suffix = contents.slice(endIndex + end.length);
  if (suffix && !suffix.startsWith("\n") && !suffix.startsWith("\r\n")) {
    throw new Error(
      "The managed project-name block in .env is malformed. Correct it before running setup.",
    );
  }
  return contents.slice(0, start) + suffix.replace(/^\r?\n/, "");
}

async function main() {
  let existing = null;
  let mode = 0o600;
  try {
    const info = await lstat(envPath);
    if (!info.isFile() || info.isSymbolicLink()) {
      throw new Error(
        ".env must be a regular file, not a symlink or directory.",
      );
    }
    mode = info.mode & 0o777;
    existing = await readFile(envPath, "utf8");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }

  const initial =
    existing ?? (await readFile(join(process.cwd(), ".env.example"), "utf8"));
  const input = createInterface({ input: stdin, output: stdout });
  const abort = new AbortController();
  input.once("close", () => abort.abort());
  let name;
  try {
    name = (
      await input.question(
        "Project name (leave blank to keep the current setting): ",
        { signal: abort.signal },
      )
    ).trim();
  } finally {
    input.close();
  }

  let updated = initial;
  if (name) {
    const contents = withoutManagedBlock(initial);
    const newline = initial.includes("\r\n") ? "\r\n" : "\n";
    const separator = contents && !contents.endsWith("\n") ? newline : "";
    updated = `${contents}${separator}${begin}${newline}${key}=${projectNameValue(name)}${newline}${end}${newline}`;
  }

  const overrides = [];
  if (process.env[key] !== undefined) overrides.push("your shell");
  for (const file of [
    ".env.development.local",
    ".env.local",
    ".env.development",
  ]) {
    const contents = await readOptional(join(process.cwd(), file));
    if (contents !== null && Object.hasOwn(parseEnv(contents), key)) {
      overrides.push(file);
    }
  }

  if (existing !== updated) {
    if ((await readOptional(envPath)) !== existing) {
      throw new Error(".env changed during setup; no changes were written.");
    }
    const temporary = `${envPath}.${randomUUID()}.tmp`;
    const handle = await open(temporary, "wx", mode);
    try {
      try {
        await handle.writeFile(updated);
      } finally {
        await handle.close();
      }
      await rename(temporary, envPath);
    } finally {
      await unlink(temporary).catch((error) => {
        if (error.code !== "ENOENT") throw error;
      });
    }
  }

  for (const source of overrides) {
    console.log(
      `${key} in ${source} takes precedence over .env during development.`,
    );
  }
  console.log(
    name ? "Local project name saved to .env." : "Project name left unchanged.",
  );
  console.log(
    "Restart the development server after changing environment values.",
  );
}

main().catch((error) => {
  console.error(`Local setup failed: ${error.message}`);
  process.exitCode = 1;
});
