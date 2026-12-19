import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { FullConfig } from "@playwright/test";

/**
 * Playwright globalSetup: record every waypoint position in the test database,
 * before any test runs, so tests/keep-positions.ts can put back whatever
 * the map's "make room" pushed aside during the run.
 */
export default function snapshotPositions(config: FullConfig) {
  // node:sqlite (Node 22.5+) has no types in this project's @types/node yet.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { DatabaseSync } = require("node:sqlite") as {
    DatabaseSync: new (
      path: string,
      opts: { readOnly: boolean },
    ) => {
      prepare: (sql: string) => { all: () => unknown[] };
      close: () => void;
    };
  };
  const dir = config.metadata.testDir;
  if (typeof dir !== "string") throw new Error("Test directory is not set.");
  process.env.PLAYWRIGHT_TEST_DIR = dir;
  const db = new DatabaseSync(join(dir, "test.db"), { readOnly: true });
  const rows = db.prepare("SELECT id, posX, posY FROM Waypoint").all() as {
    id: string;
    posX: number;
    posY: number;
  }[];
  db.close();
  writeFileSync(
    join(dir, "cognitive-tours-test-positions.json"),
    JSON.stringify(
      Object.fromEntries(rows.map((r) => [r.id, { x: r.posX, y: r.posY }])),
    ),
  );
}
