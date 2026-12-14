import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { parseMapData, type ImportPreview, type MapData } from '../app/lib/import-map';
import { restoreSql } from '../scripts/restore-production-from-backup';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { DatabaseSync } = require('node:sqlite') as {
  DatabaseSync: new (path: string) => {
    exec: (sql: string) => void;
    prepare: (sql: string) => { all: () => { id: string; origin: string }[] };
    close: () => void;
  };
};

const backup: MapData = {
  waypoints: [
    { id: 'w1', label: 'One', type: 'Feature', position: { x: 12, y: -3 }, description: '', notes: 'Notes', filePath: 'a.ts' },
    { id: 'w2', label: 'Two', type: 'Goal', position: { x: 23, y: 42 } },
  ],
  edges: [{ id: 'e1', source: 'w1', target: 'w2', label: 'supports' }],
  tours: [{
    id: 't1', name: 'Tour', description: 'Description', author: 'Author',
    createdAt: '2026-01-02T03:04:05.000Z', updatedAt: '2026-02-02T03:04:05.000Z',
    stops: [{ waypointId: 'w2', narrative: 'Next' }, { waypointId: 'w1', narrative: 'Last' }],
  }],
};
const modern: MapData = {
  waypoints: backup.waypoints.map(w => ({ ...w, origin: `origin-${w.id}` })),
  edges: backup.edges.map(e => ({ ...e, origin: `origin-${e.id}` })),
  tours: backup.tours.map(t => ({ ...t, origin: `origin-${t.id}` })),
};

test('the origin migration preserves existing records and assigns distinct identities', t => {
  const dir = mkdtempSync(join(tmpdir(), 'cognitive-tours-migration-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const db = new DatabaseSync(join(dir, 'old.db'));
  try {
    db.exec(`
      CREATE TABLE "Waypoint" ("id" TEXT PRIMARY KEY);
      CREATE TABLE "Edge" ("id" TEXT PRIMARY KEY);
      CREATE TABLE "Tour" ("id" TEXT PRIMARY KEY);
      INSERT INTO "Waypoint" VALUES ('w1'), ('w2');
      INSERT INTO "Edge" VALUES ('e1');
      INSERT INTO "Tour" VALUES ('t1');
    `);
    db.exec(readFileSync('prisma/migrations/20261214000000_add_import_origins/migration.sql', 'utf8'));
    db.exec(`INSERT INTO "Waypoint" ("id") VALUES ('older-client'); INSERT INTO "Edge" ("id") VALUES ('older-edge'); INSERT INTO "Tour" ("id") VALUES ('older-tour');`);
    for (const table of ['Waypoint', 'Edge', 'Tour']) {
      const rows = db.prepare(`SELECT id, origin FROM "${table}"`).all();
      assert.ok(rows.every(row => row.origin && row.id));
      assert.equal(new Set(rows.map(row => row.origin)).size, rows.length);
    }
    assert.throws(() => db.exec(`UPDATE "Waypoint" SET "origin" = (SELECT "origin" FROM "Waypoint" WHERE "id" = 'w1') WHERE "id" = 'w2'`));
  } finally {
    db.close();
  }
});

test('source-aware import preserves data and skips existing records atomically', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'cognitive-tours-import-test-'));
  const database = `file:${join(dir, 'test.db')}`;
  const previous = {
    DATABASE_URL: process.env.DATABASE_URL, NODE_ENV: process.env.NODE_ENV,
    EDIT_PASSCODE: process.env.EDIT_PASSCODE, SEED_ON_EMPTY: process.env.SEED_ON_EMPTY,
  };
  Object.assign(process.env, {
    DATABASE_URL: database, NODE_ENV: 'test', EDIT_PASSCODE: 'test-passcode', SEED_ON_EMPTY: 'false',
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
  const setup = spawnSync('npx', ['prisma', 'migrate', 'deploy'], { env: process.env, encoding: 'utf8' });
  assert.equal(setup.status, 0, setup.stderr || setup.stdout);
  const drift = spawnSync('npx', [
    'prisma', 'migrate', 'diff', '--from-config-datasource', '--to-schema', 'prisma/schema.prisma', '--exit-code',
  ], { env: process.env, encoding: 'utf8' });
  assert.equal(drift.status, 0, drift.stderr || drift.stdout);
  const { POST: importMap } = await import('../app/api/import/route');
  const { POST: previewMap } = await import('../app/api/import/preview/route');
  const { GET: getData } = await import('../app/api/data/route');
  const { applyReset } = await import('../app/api/reset-nightly/reset');
  const { POST: createWaypoint } = await import('../app/api/waypoints/route');
  const { POST: createEdge } = await import('../app/api/edges/route');
  const { prisma } = await import('../app/lib/db');
  disconnect = () => prisma.$disconnect();
  const post = (handler: typeof importMap, data: unknown, passcode = 'test-passcode') =>
    handler(new Request('http://localhost/api/import', {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-edit-passcode': passcode },
      body: JSON.stringify(data),
    }));
  const preview = async (data: MapData): Promise<ImportPreview> => {
    const response = await post(previewMap, data);
    assert.equal(response.status, 200);
    return await response.json() as ImportPreview;
  };
  const runImport = (data: MapData, token: string) => post(importMap, { data, token });
  const clear = async () => {
    await prisma.tourWaypoint.deleteMany();
    await prisma.tour.deleteMany();
    await prisma.edge.deleteMany();
    await prisma.waypoint.deleteMany();
  };

  await t.test('rejects invalid input and requires the passcode', async () => {
    assert.throws(() => parseMapData({ ...backup, edges: [{ ...backup.edges[0], target: 'missing' }] }), /missing waypoint/);
    assert.throws(() => parseMapData({ ...modern, waypoints: [modern.waypoints[0], { ...modern.waypoints[1], origin: 'origin-w1' }] }), /Duplicate waypoint origin/);
    assert.equal((await post(previewMap, backup, 'wrong')).status, 401);
    assert.equal((await post(importMap, { data: backup, token: 'x' }, 'wrong')).status, 401);
    assert.equal((await post(importMap, backup)).status, 400);
    assert.equal(await prisma.waypoint.count(), 0);
  });

  await t.test('recognizes the same older backup after local edits', async () => {
    const first = await preview(backup);
    assert.equal(first.legacy, true);
    assert.deepEqual(first.waypoints, { add: 2, skip: 0 });
    const response = await runImport(backup, first.token);
    assert.equal(response.status, 200);
    const imported = await response.json() as MapData;
    assert.ok(imported.waypoints.every(w => w.origin?.startsWith('legacy:')));
    await prisma.waypoint.update({ where: { id: 'w1' }, data: { label: 'Edited locally' } });
    const again = await preview(backup);
    assert.deepEqual(again.waypoints, { add: 0, skip: 2 });
    assert.deepEqual(again.edges, { add: 0, skip: 1 });
    assert.deepEqual(again.tours, { add: 0, skip: 1 });
    assert.equal((await runImport(backup, again.token)).status, 200);
    assert.equal((await prisma.waypoint.findUniqueOrThrow({ where: { id: 'w1' } })).label, 'Edited locally');
    assert.equal(await prisma.waypoint.count(), 2);
    await clear();
  });

  await t.test('imports only new records and remaps references to existing matches', async () => {
    assert.equal((await runImport(modern, (await preview(modern)).token)).status, 200);
    await prisma.waypoint.update({ where: { id: 'w1' }, data: { description: 'Local edit' } });
    const expanded: MapData = {
      waypoints: [...modern.waypoints, { id: 'w3', origin: 'origin-w3', label: 'Three', type: 'Test', position: { x: 50, y: 5 } }],
      edges: [...modern.edges, { id: 'e2', origin: 'origin-e2', source: 'w1', target: 'w3' }],
      tours: [...modern.tours, { id: 't2', origin: 'origin-t2', name: 'New tour', description: '', stops: [
        { waypointId: 'w1', narrative: 'Bridge' }, { waypointId: 'w3' },
      ] }],
    };
    const planned = await preview(expanded);
    assert.equal(planned.legacy, false);
    assert.deepEqual(planned.waypoints, { add: 1, skip: 2 });
    assert.deepEqual(planned.edges, { add: 1, skip: 1 });
    assert.deepEqual(planned.tours, { add: 1, skip: 1 });
    await prisma.waypoint.create({ data: { id: 'concurrent', origin: 'origin-w3', label: 'Concurrent', type: 'Test', posX: 1, posY: 2 } });
    assert.equal((await runImport(expanded, planned.token)).status, 409);
    assert.equal(await prisma.edge.count(), 1);
    await prisma.waypoint.delete({ where: { id: 'concurrent' } });
    const response = await runImport(expanded, (await preview(expanded)).token);
    assert.equal(response.status, 200);
    const added = await response.json() as MapData;
    assert.equal(added.waypoints.length, 1);
    assert.notEqual(added.waypoints[0].id, 'w3');
    assert.equal(added.edges[0].source, 'w1');
    assert.equal(added.edges[0].target, added.waypoints[0].id);
    assert.equal(added.tours[0].stops[0].waypointId, 'w1');
    assert.equal(added.tours[0].stops[1].waypointId, added.waypoints[0].id);
    assert.equal((await prisma.waypoint.findUniqueOrThrow({ where: { id: 'w1' } })).description, 'Local edit');
    assert.equal((await preview(expanded)).waypoints.skip, 3);

    const saved = await (await getData()).json() as MapData;
    await applyReset(prisma, saved);
    assert.deepEqual((await preview(expanded)).waypoints, { add: 0, skip: 3 });
    const db = new DatabaseSync(join(dir, 'test.db'));
    try {
      db.exec(restoreSql(saved, 'test.json', 'test'));
    } finally {
      db.close();
    }
    assert.deepEqual((await preview(expanded)).waypoints, { add: 0, skip: 3 });
    assert.deepEqual((await preview(expanded)).edges, { add: 0, skip: 2 });
    assert.deepEqual((await preview(expanded)).tours, { add: 0, skip: 2 });
    await clear();
  });

  await t.test('preserves source identity when undo recreates a waypoint and link', async () => {
    const waypoint = { ...modern.waypoints[0], id: 'restored-w' };
    const edge = { id: 'restored-e', origin: 'origin-restored-e', source: 'restored-w', target: 'restored-w' };
    assert.equal((await post(createWaypoint, waypoint)).status, 200);
    assert.equal((await post(createEdge, edge)).status, 200);
    assert.equal((await prisma.waypoint.findUniqueOrThrow({ where: { id: waypoint.id } })).origin, waypoint.origin);
    assert.equal((await prisma.edge.findUniqueOrThrow({ where: { id: edge.id } })).origin, edge.origin);
    await clear();
  });

  await t.test('rolls back earlier inserts if a later insert fails', async () => {
    await prisma.waypoint.create({ data: { id: 'existing', label: 'Existing', type: 'Feature', posX: 100, posY: 100 } });
    const planned = await preview(modern);
    await prisma.$executeRawUnsafe(`CREATE TRIGGER fail_import BEFORE INSERT ON "Tour" BEGIN SELECT RAISE(ABORT, 'test failure'); END`);
    try {
      assert.equal((await runImport(modern, planned.token)).status, 500);
      assert.equal(await prisma.waypoint.count(), 1);
      assert.equal(await prisma.edge.count(), 0);
      assert.equal(await prisma.tour.count(), 0);
    } finally {
      await prisma.$executeRawUnsafe('DROP TRIGGER fail_import');
      await clear();
    }
  });
});
