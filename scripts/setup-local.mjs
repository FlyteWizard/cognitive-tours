import { randomUUID } from "node:crypto";
import { lstat, open, readFile, rename, unlink } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { parseEnv } from "node:util";
import { normalizeGitHubRepo } from "../app/lib/github-repo.mjs";

const projectName = {
  begin: "# BEGIN Cognitive Tours local project name",
  end: "# END Cognitive Tours local project name",
  key: "NEXT_PUBLIC_PROJECT_NAME",
  description: "project-name",
};
const repository = {
  begin: "# BEGIN Cognitive Tours local repository",
  end: "# END Cognitive Tours local repository",
  key: "NEXT_PUBLIC_REPO_URL",
  description: "repository",
};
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

function withoutManagedBlock(contents, { begin, end, key, description }) {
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
      `The managed ${description} block in .env is malformed. Correct it before running setup.`,
    );
  }
  const lines = contents.slice(start, endIndex + end.length).split(/\r?\n/);
  if (lines.length !== 3 || !lines[1].startsWith(`${key}=`)) {
    throw new Error(
      `The managed ${description} block in .env is malformed. Correct it before running setup.`,
    );
  }
  const suffix = contents.slice(endIndex + end.length);
  if (suffix && !suffix.startsWith("\n") && !suffix.startsWith("\r\n")) {
    throw new Error(
      `The managed ${description} block in .env is malformed. Correct it before running setup.`,
    );
  }
  return contents.slice(0, start) + suffix.replace(/^\r?\n/, "");
}

function updateManagedBlock(contents, setting, value) {
  const remaining = withoutManagedBlock(contents, setting);
  const newline = contents.includes("\r\n") ? "\r\n" : "\n";
  const separator = remaining && !remaining.endsWith("\n") ? newline : "";
  return `${remaining}${separator}${setting.begin}${newline}${setting.key}=${value}${newline}${setting.end}${newline}`;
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
  const lines = input[Symbol.asyncIterator]();
  async function ask(prompt) {
    stdout.write(prompt);
    const result = await lines.next();
    if (result.done) throw new Error("Input ended before setup was complete.");
    return result.value.trim();
  }
  let name;
  let repo;
  try {
    name = await ask(
      "Project name (leave blank to keep the current setting): ",
    );
    const repoInput = await ask(
      "GitHub repository URL (leave blank to keep the current setting): ",
    );
    repo = repoInput ? normalizeGitHubRepo(repoInput) : "";
    if (repoInput && !repo) {
      throw new Error("Enter a valid GitHub repository URL.");
    }
  } finally {
    input.close();
  }

  let updated = initial;
  if (name)
    updated = updateManagedBlock(updated, projectName, projectNameValue(name));
  if (repo) updated = updateManagedBlock(updated, repository, `'${repo}'`);

  const overrides = [];
  for (const { key } of [projectName, repository]) {
    if (process.env[key] !== undefined)
      overrides.push({ key, source: "your shell" });
  }
  for (const file of [
    ".env.development.local",
    ".env.local",
    ".env.development",
  ]) {
    const contents = await readOptional(join(process.cwd(), file));
    if (contents !== null) {
      const values = parseEnv(contents);
      for (const { key } of [projectName, repository]) {
        if (Object.hasOwn(values, key)) overrides.push({ key, source: file });
      }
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

  for (const { key, source } of overrides) {
    console.log(
      `${key} in ${source} takes precedence over .env during development.`,
    );
  }
  console.log(
    name ? "Local project name saved to .env." : "Project name left unchanged.",
  );
  console.log(
    repo ? "Local repository saved to .env." : "Repository left unchanged.",
  );
  console.log(
    "Restart the development server after changing environment values.",
  );
}

main().catch((error) => {
  console.error(`Local setup failed: ${error.message}`);
  process.exitCode = 1;
});
