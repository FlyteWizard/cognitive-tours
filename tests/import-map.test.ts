import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import {
  parseMapData,
  type ImportPreview,
  type MapData,
} from "../app/lib/import-map";
import {
  INITIAL_EDGES,
  INITIAL_TOURS,
  INITIAL_WAYPOINTS,
} from "../app/lib/mock-data";
import { restoreSql } from "../scripts/restore-production-from-backup";

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { DatabaseSync } = require("node:sqlite") as {
  DatabaseSync: new (path: string) => {
    exec: (sql: string) => void;
    prepare: (sql: string) => { all: () => { id: string; origin: string }[] };
    close: () => void;
  };
};

const backup: MapData = {
  waypoints: [
    {
      id: "w1",
      label: "One",
      type: "Feature",
      position: { x: 12, y: -3 },
      description: "",
      notes: "Notes",
      filePath: "a.ts",
      author: "Waypoint author",
      updatedAt: "2025-01-02T03:04:05.000Z",
    },
    { id: "w2", label: "Two", type: "Goal", position: { x: 23, y: 42 } },
  ],
  edges: [{ id: "e1", source: "w1", target: "w2", label: "supports" }],
  tours: [
    {
      id: "t1",
      name: "Tour",
      description: "Description",
      author: "Author",
      createdAt: "2026-01-02T03:04:05.000Z",
      updatedAt: "2026-02-02T03:04:05.000Z",
      stops: [
        { waypointId: "w2", narrative: "Next" },
        { waypointId: "w1", narrative: "Last" },
      ],
    },
  ],
};
const modern: MapData = {
  waypoints: backup.waypoints.map((w) => ({ ...w, origin: `origin-${w.id}` })),
  edges: backup.edges.map((e) => ({ ...e, origin: `origin-${e.id}` })),
  tours: backup.tours.map((t) => ({ ...t, origin: `origin-${t.id}` })),
};

test("the origin migration preserves existing records and assigns distinct identities", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "cognitive-tours-migration-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const db = new DatabaseSync(join(dir, "old.db"));
  try {
    db.exec(`
      CREATE TABLE "Waypoint" ("id" TEXT PRIMARY KEY);
      CREATE TABLE "Edge" ("id" TEXT PRIMARY KEY);
      CREATE TABLE "Tour" ("id" TEXT PRIMARY KEY);
      INSERT INTO "Waypoint" VALUES ('w1'), ('w2');
      INSERT INTO "Edge" VALUES ('e1');
      INSERT INTO "Tour" VALUES ('t1');
    `);
    db.exec(
      readFileSync(
        "prisma/migrations/20261214000000_add_import_origins/migration.sql",
        "utf8",
      ),
    );
    db.exec(
      `INSERT INTO "Waypoint" ("id") VALUES ('older-client'); INSERT INTO "Edge" ("id") VALUES ('older-edge'); INSERT INTO "Tour" ("id") VALUES ('older-tour');`,
    );
    for (const table of ["Waypoint", "Edge", "Tour"]) {
      const rows = db.prepare(`SELECT id, origin FROM "${table}"`).all();
      assert.ok(rows.every((row) => row.origin && row.id));
      assert.equal(new Set(rows.map((row) => row.origin)).size, rows.length);
    }
    assert.throws(() =>
      db.exec(
        `UPDATE "Waypoint" SET "origin" = (SELECT "origin" FROM "Waypoint" WHERE "id" = 'w1') WHERE "id" = 'w2'`,
      ),
    );
  } finally {
    db.close();
  }
});

test("the waypoint metadata migration leaves existing metadata unknown", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "cognitive-tours-metadata-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const db = new DatabaseSync(join(dir, "old.db"));
  try {
    db.exec(`
      CREATE TABLE "Waypoint" ("id" TEXT PRIMARY KEY, "label" TEXT NOT NULL);
      INSERT INTO "Waypoint" VALUES ('old', 'Existing waypoint');
    `);
    db.exec(
      readFileSync(
        "prisma/migrations/20261223000000_add_waypoint_metadata/migration.sql",
        "utf8",
      ),
    );
    assert.deepEqual(
      db.prepare('SELECT id, label, author, updatedAt FROM "Waypoint"').all(),
      [
        Object.assign(Object.create(null), {
          id: "old",
          label: "Existing waypoint",
          author: null,
          updatedAt: null,
        }),
      ],
    );
  } finally {
    db.close();
  }
});

test("source-aware import preserves data and skips existing records atomically", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "cognitive-tours-import-test-"));
  const database = `file:${join(dir, "test.db")}`;
  const previous = {
    DATABASE_URL: process.env.DATABASE_URL,
    NODE_ENV: process.env.NODE_ENV,
    EDIT_PASSCODE: process.env.EDIT_PASSCODE,
    SEED_ON_EMPTY: process.env.SEED_ON_EMPTY,
  };
  Object.assign(process.env, {
    DATABASE_URL: database,
    NODE_ENV: "test",
    EDIT_PASSCODE: "test-passcode",
    SEED_ON_EMPTY: "false",
  });
  let disconnect = async () => {};
  t.after(async () => {
    await disconnect();
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    rmSync(dir, { recursive: true, force: true });
  });
  const setup = spawnSync("npx", ["prisma", "migrate", "deploy"], {
    env: process.env,
    encoding: "utf8",
  });
  assert.equal(setup.status, 0, setup.stderr || setup.stdout);
  const drift = spawnSync(
    "npx",
    [
      "prisma",
      "migrate",
      "diff",
      "--from-config-datasource",
      "--to-schema",
      "prisma/schema.prisma",
      "--exit-code",
    ],
    { env: process.env, encoding: "utf8" },
  );
  assert.equal(drift.status, 0, drift.stderr || drift.stdout);
  const { POST: importMap } = await import("../app/api/import/route");
  const { POST: previewMap } = await import("../app/api/import/preview/route");
  const { GET: getData } = await import("../app/api/data/route");
  const { applyReset } = await import("../app/api/reset-nightly/reset");
  const { POST: createWaypoint } = await import("../app/api/waypoints/route");
  const { PUT: updateWaypoint } =
    await import("../app/api/waypoints/[id]/route");
  const { POST: createEdge } = await import("../app/api/edges/route");
  const { POST: saveLayout, DELETE: undoLayout } =
    await import("../app/api/layout/route");
  const { prisma } = await import("../app/lib/db");
  disconnect = () => prisma.$disconnect();
  const post = (
    handler: typeof importMap,
    data: unknown,
    passcode = "test-passcode",
  ) =>
    handler(
      new Request("http://localhost/api/import", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-edit-passcode": passcode,
        },
        body: JSON.stringify(data),
      }),
    );
  const preview = async (data: MapData): Promise<ImportPreview> => {
    const response = await post(previewMap, data);
    assert.equal(response.status, 200);
    return (await response.json()) as ImportPreview;
  };
  const runImport = (
    data: MapData,
    token: string,
    replaceTourIds: string[] = [],
  ) => post(importMap, { data, token, replaceTourIds });
  const clear = async () => {
    await prisma.tourWaypoint.deleteMany();
    await prisma.tour.deleteMany();
    await prisma.edge.deleteMany();
    await prisma.waypoint.deleteMany();
  };

  await t.test(
    "seeds coherent tours once without overwriting local edits",
    async () => {
      await clear();
      process.env.SEED_ON_EMPTY = "true";
      const firstSeed = INITIAL_WAYPOINTS[0];
      const originalAuthor = firstSeed.author;
      const originalUpdatedAt = firstSeed.updatedAt;
      firstSeed.author = "Seed contributor";
      firstSeed.updatedAt = "2026-01-02T03:04:05.000Z";
      const firstTour = INITIAL_TOURS[0];
      const originalTourMetadata = {
        author: firstTour.author,
        createdAt: firstTour.createdAt,
        updatedAt: firstTour.updatedAt,
      };
      firstTour.author = "Tour contributor";
      firstTour.createdAt = "2025-01-02T03:04:05.000Z";
      firstTour.updatedAt = "2026-01-02T03:04:05.000Z";
      try {
        await prisma.waypoint.create({
          data: {
            id: "local-only",
            label: "Local waypoint",
            type: "Feature",
            posX: 0,
            posY: 0,
          },
        });
        const populated = await getData();
        assert.equal(populated.status, 200);
        const local = (await populated.json()) as MapData;
        assert.deepEqual(
          local.waypoints.map(({ id }) => id),
          ["local-only"],
        );
        assert.deepEqual(local.tours, []);
        await clear();

        const seedStarted = Math.floor(Date.now() / 1000) * 1000;
        const response = await getData();
        const seedFinished = Date.now();
        assert.equal(response.status, 200);
        const seeded = (await response.json()) as MapData;
        const ids = new Set(seeded.waypoints.map((waypoint) => waypoint.id));
        assert.equal(ids.size, INITIAL_WAYPOINTS.length);
        for (const expected of INITIAL_WAYPOINTS) {
          const waypoint = seeded.waypoints.find(
            ({ id }) => id === expected.id,
          );
          assert.ok(waypoint);
          assert.equal(waypoint.filePath, expected.filePath);
          assert.equal(waypoint.description, expected.description);
          assert.equal(waypoint.notes, expected.notes);
          assert.equal(waypoint.author, expected.author);
          assert.equal(waypoint.updatedAt, expected.updatedAt);
          if (waypoint.filePath) assert.ok(existsSync(waypoint.filePath));
        }
        assert.ok(
          seeded.waypoints.some(
            (waypoint) =>
              waypoint.author === undefined && waypoint.updatedAt === undefined,
          ),
        );
        const byId = (a: { id: string }, b: { id: string }) =>
          a.id.localeCompare(b.id);
        assert.deepEqual(
          seeded.edges
            .map(({ id, source, target, label }) => ({
              id,
              source,
              target,
              label,
            }))
            .sort(byId),
          INITIAL_EDGES.map(({ id, source, target, label }) => ({
            id,
            source,
            target,
            label,
          })).sort(byId),
        );
        for (const edge of seeded.edges) {
          assert.ok(ids.has(edge.source) && ids.has(edge.target));
          assert.ok(edge.label?.trim());
        }
        assert.equal(seeded.tours.length, INITIAL_TOURS.length);
        for (const expected of INITIAL_TOURS) {
          const tour = seeded.tours.find(({ id }) => id === expected.id);
          assert.ok(tour);
          assert.equal(tour.description, expected.description);
          assert.deepEqual(tour.stops, expected.stops);
          assert.ok(
            tour.stops.every(
              (stop) => ids.has(stop.waypointId) && stop.narrative?.trim(),
            ),
          );
        }
        const metadataTour = seeded.tours.find(
          (tour) => tour.id === firstTour.id,
        );
        assert.equal(metadataTour?.author, firstTour.author);
        assert.equal(metadataTour?.createdAt, firstTour.createdAt);
        assert.equal(metadataTour?.updatedAt, firstTour.updatedAt);
        const noMetadataSeed = INITIAL_TOURS.find(
          (tour) =>
            tour.id !== firstTour.id &&
            tour.author === undefined &&
            tour.createdAt === undefined &&
            tour.updatedAt === undefined,
        );
        assert.ok(noMetadataSeed);
        const defaultTour = seeded.tours.find(
          (tour) => tour.id === noMetadataSeed.id,
        );
        assert.ok(defaultTour);
        assert.equal(defaultTour.author, undefined);
        for (const timestamp of [
          defaultTour.createdAt,
          defaultTour.updatedAt,
        ]) {
          assert.ok(timestamp);
          const time = Date.parse(timestamp);
          assert.ok(time >= seedStarted && time <= seedFinished);
        }
        const walkthrough = seeded.tours.find(
          ({ name }) => name === "Repository Walkthrough",
        );
        assert.ok(walkthrough);
        assert.equal(walkthrough.stops.length, 10);
        assert.deepEqual(
          walkthrough.stops.slice(6, 9).map((stop) => stop.waypointId),
          ["w07", "w08", "w-1797762293474-q1sgp8"],
        );
        assert.ok(walkthrough.description.includes("Copilot"));
        for (const stop of walkthrough.stops) {
          assert.ok(
            seeded.waypoints.find(({ id }) => id === stop.waypointId)?.filePath,
          );
        }

        await prisma.waypoint.update({
          where: { id: INITIAL_WAYPOINTS[0].id },
          data: { description: "Locally edited waypoint" },
        });
        await prisma.tour.update({
          where: { id: INITIAL_TOURS[0].id },
          data: { description: "Locally edited tour" },
        });
        const reread = await getData();
        assert.equal(reread.status, 200);
        const existing = (await reread.json()) as MapData;
        assert.equal(
          existing.waypoints.find(({ id }) => id === INITIAL_WAYPOINTS[0].id)
            ?.description,
          "Locally edited waypoint",
        );
        assert.equal(
          existing.tours.find(({ id }) => id === INITIAL_TOURS[0].id)
            ?.description,
          "Locally edited tour",
        );
        assert.deepEqual(
          existing.tours.find(({ id }) => id === INITIAL_TOURS[0].id)?.stops,
          INITIAL_TOURS[0].stops,
        );
      } finally {
        if (originalAuthor === undefined) delete firstSeed.author;
        else firstSeed.author = originalAuthor;
        if (originalUpdatedAt === undefined) delete firstSeed.updatedAt;
        else firstSeed.updatedAt = originalUpdatedAt;
        if (originalTourMetadata.author === undefined) delete firstTour.author;
        else firstTour.author = originalTourMetadata.author;
        if (originalTourMetadata.createdAt === undefined)
          delete firstTour.createdAt;
        else firstTour.createdAt = originalTourMetadata.createdAt;
        if (originalTourMetadata.updatedAt === undefined)
          delete firstTour.updatedAt;
        else firstTour.updatedAt = originalTourMetadata.updatedAt;
        process.env.SEED_ON_EMPTY = "false";
        await clear();
      }
    },
  );

  await t.test("layout changes require the edit passcode", async () => {
    const request = (method: string, passcode?: string) =>
      new Request("http://localhost/api/layout", {
        method,
        headers: {
          "content-type": "application/json",
          ...(passcode ? { "x-edit-passcode": passcode } : {}),
        },
        ...(method === "POST" ? { body: "{}" } : {}),
      });
    assert.equal((await saveLayout(request("POST"))).status, 401);
    assert.equal((await undoLayout(request("DELETE"))).status, 401);
    assert.equal(
      (await saveLayout(request("POST", "test-passcode"))).status,
      400,
    );
  });

  await t.test(
    "waypoint dates change only with content and support unknown dates",
    async () => {
      const waypoint = {
        id: "metadata-test",
        label: "Metadata",
        type: "Feature",
        author: "Author",
        updatedAt: "2020-01-01T00:00:00.000Z",
        position: { x: 0, y: 0 },
      };
      const created = await post(createWaypoint, waypoint);
      assert.equal(created.status, 200);
      assert.equal((await created.json()).updatedAt, waypoint.updatedAt);
      const update = (data: object) =>
        updateWaypoint(
          new Request("http://localhost/api/waypoints/metadata-test", {
            method: "PUT",
            headers: {
              "content-type": "application/json",
              "x-edit-passcode": "test-passcode",
            },
            body: JSON.stringify(data),
          }),
          { params: Promise.resolve({ id: waypoint.id }) },
        );
      assert.equal((await update({ author: 42 })).status, 400);
      assert.equal(
        (await post(createWaypoint, { ...waypoint, id: "invalid", author: 42 }))
          .status,
        400,
      );
      const moved = await update({ position: { x: 25, y: 30 } });
      assert.equal((await moved.json()).updatedAt, waypoint.updatedAt);
      const unchanged = await update({
        label: waypoint.label,
        author: "Author",
      });
      assert.equal((await unchanged.json()).updatedAt, waypoint.updatedAt);
      const edited = await update({ author: "" });
      const saved = await edited.json();
      assert.equal(saved.author, undefined);
      assert.ok(Date.parse(saved.updatedAt) > Date.parse(waypoint.updatedAt));
      await clear();

      const legacy = await post(createWaypoint, {
        ...waypoint,
        updatedAt: null,
      });
      assert.equal(legacy.status, 200);
      assert.equal((await legacy.json()).updatedAt, undefined);
      const noChange = await update({ position: { x: 5, y: 5 } });
      assert.equal((await noChange.json()).updatedAt, undefined);
      const firstEdit = await update({ notes: "New content" });
      assert.ok((await firstEdit.json()).updatedAt);
      await clear();

      const fresh = await post(createWaypoint, {
        ...waypoint,
        updatedAt: undefined,
      });
      assert.ok((await fresh.json()).updatedAt);
      await clear();
    },
  );

  await t.test("rejects invalid input and requires the passcode", async () => {
    assert.throws(
      () =>
        parseMapData({
          ...backup,
          waypoints: [
            { ...backup.waypoints[0], updatedAt: "not-a-date" },
            backup.waypoints[1],
          ],
        }),
      /Waypoint 1 updatedAt must be a valid date/,
    );
    assert.throws(
      () =>
        parseMapData({
          ...backup,
          edges: [{ ...backup.edges[0], target: "missing" }],
        }),
      /missing waypoint/,
    );
    assert.throws(
      () =>
        parseMapData({
          ...modern,
          waypoints: [
            modern.waypoints[0],
            { ...modern.waypoints[1], origin: "origin-w1" },
          ],
        }),
      /Duplicate waypoint origin/,
    );
    assert.equal((await post(previewMap, backup, "wrong")).status, 401);
    assert.equal(
      (await post(importMap, { data: backup, token: "x" }, "wrong")).status,
      401,
    );
    assert.equal((await post(importMap, backup)).status, 400);
    assert.equal(await prisma.waypoint.count(), 0);
  });

  await t.test(
    "recognizes the same older backup after local edits",
    async () => {
      const first = await preview(backup);
      assert.equal(first.legacy, true);
      assert.deepEqual(first.waypoints, { add: 2, skip: 0 });
      const response = await runImport(backup, first.token);
      assert.equal(response.status, 200);
      const imported = (await response.json()) as MapData;
      assert.ok(
        imported.waypoints.every((w) => w.origin?.startsWith("legacy:")),
      );
      assert.equal(imported.waypoints[0].author, "Waypoint author");
      assert.equal(
        imported.waypoints[0].updatedAt,
        backup.waypoints[0].updatedAt,
      );
      assert.equal(imported.waypoints[1].updatedAt, undefined);
      await prisma.waypoint.update({
        where: { id: "w1" },
        data: { label: "Edited locally" },
      });
      const again = await preview(backup);
      assert.deepEqual(again.waypoints, { add: 0, skip: 2 });
      assert.deepEqual(again.edges, { add: 0, skip: 1 });
      assert.deepEqual(again.tours, { add: 0, skip: 1 });
      assert.equal((await runImport(backup, again.token)).status, 200);
      assert.equal(
        (await prisma.waypoint.findUniqueOrThrow({ where: { id: "w1" } }))
          .label,
        "Edited locally",
      );
      assert.equal(await prisma.waypoint.count(), 2);
      await clear();
    },
  );

  await t.test(
    "imports only new records and remaps references to existing matches",
    async () => {
      assert.equal(
        (await runImport(modern, (await preview(modern)).token)).status,
        200,
      );
      await prisma.waypoint.update({
        where: { id: "w1" },
        data: { description: "Local edit" },
      });
      const expanded: MapData = {
        waypoints: [
          ...modern.waypoints,
          {
            id: "w3",
            origin: "origin-w3",
            label: "Three",
            type: "Test",
            position: { x: 50, y: 5 },
          },
        ],
        edges: [
          ...modern.edges,
          { id: "e2", origin: "origin-e2", source: "w1", target: "w3" },
        ],
        tours: [
          ...modern.tours,
          {
            id: "t2",
            origin: "origin-t2",
            name: "New tour",
            description: "",
            stops: [
              { waypointId: "w1", narrative: "Bridge" },
              { waypointId: "w3" },
            ],
          },
        ],
      };
      const planned = await preview(expanded);
      assert.equal(planned.legacy, false);
      assert.deepEqual(planned.waypoints, { add: 1, skip: 2 });
      assert.deepEqual(planned.edges, { add: 1, skip: 1 });
      assert.deepEqual(planned.tours, { add: 1, skip: 1 });
      await prisma.waypoint.create({
        data: {
          id: "concurrent",
          origin: "origin-w3",
          label: "Concurrent",
          type: "Test",
          posX: 1,
          posY: 2,
        },
      });
      assert.equal((await runImport(expanded, planned.token)).status, 409);
      assert.equal(await prisma.edge.count(), 1);
      await prisma.waypoint.delete({ where: { id: "concurrent" } });
      const response = await runImport(
        expanded,
        (await preview(expanded)).token,
      );
      assert.equal(response.status, 200);
      const added = (await response.json()) as MapData;
      assert.equal(added.waypoints.length, 1);
      assert.notEqual(added.waypoints[0].id, "w3");
      assert.equal(added.edges[0].source, "w1");
      assert.equal(added.edges[0].target, added.waypoints[0].id);
      assert.equal(added.tours[0].stops[0].waypointId, "w1");
      assert.equal(added.tours[0].stops[1].waypointId, added.waypoints[0].id);
      assert.equal(
        (await prisma.waypoint.findUniqueOrThrow({ where: { id: "w1" } }))
          .description,
        "Local edit",
      );
      assert.equal((await preview(expanded)).waypoints.skip, 3);

      const saved = (await (await getData()).json()) as MapData;
      await prisma.layoutRecovery.create({
        data: { id: "full-map", before: "[]", applied: "[]" },
      });
      await applyReset(prisma, saved);
      assert.equal(await prisma.layoutRecovery.count(), 0);
      assert.equal(
        (
          await prisma.waypoint.findUniqueOrThrow({ where: { id: "w1" } })
        ).updatedAt?.toISOString(),
        backup.waypoints[0].updatedAt,
      );
      assert.deepEqual((await preview(expanded)).waypoints, {
        add: 0,
        skip: 3,
      });
      const db = new DatabaseSync(join(dir, "test.db"));
      await prisma.layoutRecovery.create({
        data: { id: "full-map", before: "[]", applied: "[]" },
      });
      try {
        db.exec(restoreSql(saved, "test.json", "test"));
      } finally {
        db.close();
      }
      assert.equal(await prisma.layoutRecovery.count(), 0);
      const restoredWaypoint = await prisma.waypoint.findUniqueOrThrow({
        where: { id: "w1" },
      });
      assert.equal(restoredWaypoint.author, "Waypoint author");
      assert.equal(
        restoredWaypoint.updatedAt?.toISOString(),
        backup.waypoints[0].updatedAt,
      );
      assert.equal(
        (await prisma.waypoint.findUniqueOrThrow({ where: { id: "w2" } }))
          .updatedAt,
        null,
      );
      assert.deepEqual((await preview(expanded)).waypoints, {
        add: 0,
        skip: 3,
      });
      assert.deepEqual((await preview(expanded)).edges, { add: 0, skip: 2 });
      assert.deepEqual((await preview(expanded)).tours, { add: 0, skip: 2 });
      await clear();
    },
  );

  await t.test(
    "preserves source identity when undo recreates a waypoint and link",
    async () => {
      const waypoint = { ...modern.waypoints[0], id: "restored-w" };
      const edge = {
        id: "restored-e",
        origin: "origin-restored-e",
        source: "restored-w",
        target: "restored-w",
      };
      assert.equal((await post(createWaypoint, waypoint)).status, 200);
      assert.equal((await post(createEdge, edge)).status, 200);
      assert.equal(
        (
          await prisma.waypoint.findUniqueOrThrow({
            where: { id: waypoint.id },
          })
        ).origin,
        waypoint.origin,
      );
      assert.equal(
        (await prisma.edge.findUniqueOrThrow({ where: { id: edge.id } }))
          .origin,
        edge.origin,
      );
      await clear();
    },
  );

  await t.test(
    "reviews and replaces only selected tours without losing concurrent edits",
    async () => {
      const initial: MapData = {
        ...modern,
        tours: [
          ...modern.tours,
          {
            id: "t2",
            origin: "origin-t2",
            name: "Other tour",
            description: "Original other",
            stops: [{ waypointId: "w1", narrative: "Other narrative" }],
          },
        ],
      };
      assert.equal(
        (await runImport(initial, (await preview(initial)).token)).status,
        200,
      );
      await prisma.waypoint.update({
        where: { id: "w1" },
        data: { description: "Local waypoint edit" },
      });
      await prisma.tour.update({
        where: { id: "t1" },
        data: { description: "Local tour edit" },
      });
      const before = await prisma.tour.findUniqueOrThrow({
        where: { id: "t1" },
      });
      const changed: MapData = {
        ...initial,
        waypoints: [
          ...initial.waypoints,
          {
            id: "w3",
            origin: "origin-w3",
            label: "Three",
            type: "Test",
            position: { x: 50, y: 5 },
          },
        ],
        tours: [
          {
            ...initial.tours[0],
            name: "Backup tour",
            description: "Backup description",
            author: "Backup author",
            stops: [
              { waypointId: "w3", narrative: "New narrative" },
              { waypointId: "w1" },
            ],
          },
          { ...initial.tours[1], description: "Changed other" },
        ],
      };
      const planned = await preview(changed);
      assert.equal(planned.tourChanges.length, 2);
      assert.equal(
        planned.tourChanges[0].current.description,
        "Local tour edit",
      );
      assert.equal(planned.tourChanges[0].backup.stops[0].label, "Three");
      assert.equal(
        planned.tourChanges[0].backup.stops[0].narrative,
        "New narrative",
      );
      assert.equal(
        (await runImport(changed, planned.token, ["not-in-preview"])).status,
        400,
      );
      assert.equal(
        (await runImport(changed, planned.token, ["t1", "t1"])).status,
        400,
      );
      await prisma.tourWaypoint.updateMany({
        where: { tourId: "t1", order: 0 },
        data: { narrative: "Concurrent narrative" },
      });
      assert.equal(
        (await runImport(changed, planned.token, ["t1"])).status,
        409,
      );
      assert.equal(await prisma.waypoint.count(), 2);
      assert.equal(
        (
          await prisma.tourWaypoint.findFirstOrThrow({
            where: { tourId: "t1", order: 0 },
          })
        ).narrative,
        "Concurrent narrative",
      );

      const refreshed = await preview(changed);
      assert.equal(
        refreshed.tourChanges[0].current.stops[0].narrative,
        "Concurrent narrative",
      );
      await prisma.$executeRawUnsafe(
        `CREATE TRIGGER fail_tour_replace BEFORE UPDATE ON "Tour" BEGIN SELECT RAISE(ABORT, 'test failure'); END`,
      );
      try {
        assert.equal(
          (await runImport(changed, refreshed.token, ["t1"])).status,
          500,
        );
        assert.equal(await prisma.waypoint.count(), 2);
        assert.equal(
          (await prisma.tour.findUniqueOrThrow({ where: { id: "t1" } }))
            .description,
          "Local tour edit",
        );
      } finally {
        await prisma.$executeRawUnsafe("DROP TRIGGER fail_tour_replace");
      }

      const response = await runImport(
        changed,
        (await preview(changed)).token,
        ["t1"],
      );
      assert.equal(response.status, 200);
      const result = (await response.json()) as MapData & {
        updatedTours: MapData["tours"];
      };
      assert.equal(result.tours.length, 0);
      assert.equal(result.updatedTours.length, 1);
      const replacement = result.updatedTours[0];
      assert.equal(replacement.id, "t1");
      assert.equal(replacement.origin, "origin-t1");
      assert.equal(replacement.createdAt, before.createdAt.toISOString());
      assert.equal(replacement.name, "Backup tour");
      assert.equal(replacement.description, "Backup description");
      assert.equal(replacement.author, "Backup author");
      assert.equal(replacement.stops[0].waypointId, result.waypoints[0].id);
      assert.equal(replacement.stops[0].narrative, "New narrative");
      assert.equal(replacement.stops[1].waypointId, "w1");
      assert.equal(
        (await prisma.waypoint.findUniqueOrThrow({ where: { id: "w1" } }))
          .description,
        "Local waypoint edit",
      );
      assert.equal(
        (await prisma.tour.findUniqueOrThrow({ where: { id: "t2" } }))
          .description,
        "Original other",
      );
      const after = await preview(changed);
      assert.deepEqual(
        after.tourChanges.map((t) => t.sourceId),
        ["t2"],
      );
      await prisma.tour.update({
        where: { id: "t1" },
        data: { description: "Another local edit" },
      });
      const both = await runImport(changed, (await preview(changed)).token, [
        "t1",
        "t2",
      ]);
      assert.equal(both.status, 200);
      const bothResult = (await both.json()) as {
        updatedTours: MapData["tours"];
      };
      assert.deepEqual(
        new Set(bothResult.updatedTours.map((t) => t.id)),
        new Set(["t1", "t2"]),
      );
      assert.equal(
        (await prisma.tour.findUniqueOrThrow({ where: { id: "t2" } }))
          .description,
        "Changed other",
      );
      assert.equal((await preview(changed)).tourChanges.length, 0);
      await clear();
    },
  );

  await t.test(
    "rolls back earlier inserts if a later insert fails",
    async () => {
      await prisma.waypoint.create({
        data: {
          id: "existing",
          label: "Existing",
          type: "Feature",
          posX: 100,
          posY: 100,
        },
      });
      const planned = await preview(modern);
      await prisma.$executeRawUnsafe(
        `CREATE TRIGGER fail_import BEFORE INSERT ON "Tour" BEGIN SELECT RAISE(ABORT, 'test failure'); END`,
      );
      try {
        assert.equal((await runImport(modern, planned.token)).status, 500);
        assert.equal(await prisma.waypoint.count(), 1);
        assert.equal(await prisma.edge.count(), 0);
        assert.equal(await prisma.tour.count(), 0);
      } finally {
        await prisma.$executeRawUnsafe("DROP TRIGGER fail_import");
        await clear();
      }
    },
  );

  await t.test(
    "the fictional examples preview additions and a changed tour",
    async () => {
      const initial = parseMapData(
        JSON.parse(readFileSync("examples/import-initial.json", "utf8")),
      );
      const modified = parseMapData(
        JSON.parse(readFileSync("examples/import-modified.json", "utf8")),
      );
      const first = await preview(initial);
      const importedInitial = await runImport(initial, first.token);
      assert.equal(importedInitial.status, 200);
      const initialData = (await (await getData()).json()) as MapData;
      const importedNeed = initialData.waypoints.find(
        (waypoint) => waypoint.id === "example-import-need",
      );
      assert.equal(importedNeed?.author, "Example contributor");
      assert.equal(importedNeed?.updatedAt, "2026-12-01T10:00:00.000Z");
      assert.equal(
        initialData.waypoints.find(
          (waypoint) => waypoint.id === "example-import-risk",
        )?.updatedAt,
        undefined,
      );
      const next = await preview(modified);
      assert.deepEqual(next.waypoints, { add: 1, skip: 4 });
      assert.deepEqual(next.edges, { add: 1, skip: 3 });
      assert.deepEqual(next.tours, { add: 1, skip: 1 });
      assert.equal(next.tourChanges.length, 1);
      assert.equal(next.tourChanges[0].current.name, "Importing a map safely");
      assert.notEqual(
        next.tourChanges[0].current.description,
        next.tourChanges[0].backup.description,
      );
      const importedModified = await runImport(modified, next.token);
      assert.equal(importedModified.status, 200);
      const modifiedData = (await (await getData()).json()) as MapData;
      const importedReview = modifiedData.waypoints.find(
        (waypoint) => waypoint.origin === "example-import-origin-tour-review",
      );
      assert.equal(importedReview?.author, "Example contributor");
      assert.equal(importedReview?.updatedAt, "2026-12-03T10:00:00.000Z");
      await clear();
    },
  );
});
