import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { parseMapData } from '../app/lib/import-map';

const backup = {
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

test('importing a map validates and writes atomically', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'cognitive-tours-import-test-'));
  const database = `file:${join(dir, 'test.db')}`;
  const previous = { DATABASE_URL: process.env.DATABASE_URL, NODE_ENV: process.env.NODE_ENV, EDIT_PASSCODE: process.env.EDIT_PASSCODE };
  process.env.DATABASE_URL = database;
  Object.assign(process.env, { NODE_ENV: 'test' });
  process.env.EDIT_PASSCODE = 'test-passcode';
  let disconnect = async () => {};
  t.after(async () => {
    await disconnect();
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    rmSync(dir, { recursive: true, force: true });
  });
  const setup = spawnSync('npx', ['prisma', 'db', 'push'], { env: process.env, encoding: 'utf8' });
  assert.equal(setup.status, 0, setup.stderr);
  const { POST } = await import('../app/api/import/route');
  const { prisma } = await import('../app/lib/db');
  disconnect = () => prisma.$disconnect();
  const request = (data: unknown, passcode = 'test-passcode') => POST(new Request('http://localhost/api/import', {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-edit-passcode': passcode },
    body: JSON.stringify(data),
  }));
  const clear = async () => {
    await prisma.tourWaypoint.deleteMany();
    await prisma.tour.deleteMany();
    await prisma.edge.deleteMany();
    await prisma.waypoint.deleteMany();
  };

  await t.test('rejects invalid input and missing references before writing', async () => {
    assert.throws(() => parseMapData({ ...backup, edges: [{ ...backup.edges[0], target: 'missing' }] }), /missing waypoint/);
    assert.throws(() => parseMapData({ ...backup, waypoints: [backup.waypoints[0], backup.waypoints[0]] }), /Duplicate waypoint/);
    assert.throws(() => parseMapData({ ...backup, waypoints: [{ ...backup.waypoints[0], type: 'Wrong' }] }), /unknown type/);
    assert.throws(() => parseMapData({ ...backup, tours: [{ ...backup.tours[0], createdAt: 'not a date' }] }), /valid date/);
    assert.throws(() => parseMapData({ ...backup, waypoints: [{ ...backup.waypoints[0], position: { x: Infinity, y: 1 } }] }), /finite/);
    const response = await request({ ...backup, tours: [{ ...backup.tours[0], stops: [{ waypointId: 'missing' }] }] });
    assert.equal(response.status, 400);
    assert.equal(await prisma.waypoint.count(), 0);
    assert.equal((await request(backup, 'wrong')).status, 401);
  });

  await t.test('merges into a map containing only a tour', async () => {
    await prisma.tour.create({ data: { id: 'existing', name: 'Existing', description: '' } });
    const response = await request(backup);
    assert.equal(response.status, 200);
    const imported = await response.json();
    assert.notEqual(imported.waypoints[0].id, backup.waypoints[0].id);
    assert.equal(await prisma.waypoint.count(), 2);
    assert.equal(await prisma.tour.count(), 2);
    await clear();
  });

  await t.test('imports the complete backup unchanged into an empty map', async () => {
    const response = await request(backup);
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.deepEqual(result, backup);
    await clear();
  });

  await t.test('merges copies with remapped references and preserves existing data', async () => {
    assert.equal((await request(backup)).status, 200);
    const originalWaypoints = await prisma.waypoint.findMany({ orderBy: { id: 'asc' } });
    const originalEdges = await prisma.edge.findMany({ orderBy: { id: 'asc' } });
    const originalTours = await prisma.tour.findMany({ include: { waypoints: true }, orderBy: { id: 'asc' } });

    const response = await request(backup);
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(result.waypoints.length, 2);
    const first = result.waypoints.find((w: { label: string }) => w.label === 'One');
    const second = result.waypoints.find((w: { label: string }) => w.label === 'Two');
    assert.notEqual(first.id, 'w1');
    assert.notEqual(second.id, 'w2');
    assert.equal(first.position.x, 23 + 300);
    assert.equal(second.position.x - first.position.x, 11);
    assert.equal(first.position.y, -3);
    assert.equal(second.position.y, 42);
    assert.notEqual(result.edges[0].id, 'e1');
    assert.equal(result.edges[0].source, first.id);
    assert.equal(result.edges[0].target, second.id);
    assert.notEqual(result.tours[0].id, 't1');
    assert.deepEqual(result.tours[0].stops, [
      { waypointId: second.id, narrative: 'Next' }, { waypointId: first.id, narrative: 'Last' },
    ]);
    assert.equal(result.tours[0].createdAt, backup.tours[0].createdAt);
    assert.equal(result.tours[0].author, backup.tours[0].author);
    assert.deepEqual(await prisma.waypoint.findMany({ where: { id: { in: ['w1', 'w2'] } }, orderBy: { id: 'asc' } }), originalWaypoints);
    assert.deepEqual(await prisma.edge.findMany({ where: { id: 'e1' }, orderBy: { id: 'asc' } }), originalEdges);
    assert.deepEqual(await prisma.tour.findMany({ where: { id: 't1' }, include: { waypoints: true }, orderBy: { id: 'asc' } }), originalTours);

    const another = await request(backup);
    assert.equal(another.status, 200);
    const anotherResult = await another.json();
    assert.notEqual(anotherResult.waypoints[0].id, first.id);
    assert.equal(await prisma.waypoint.count(), 6);
    await clear();
  });

  await t.test('rolls back earlier inserts if a later insert fails on a populated map', async () => {
    await prisma.waypoint.create({
      data: { id: 'existing', label: 'Existing', type: 'Feature', posX: 100, posY: 100 },
    });
    await prisma.$executeRawUnsafe(`CREATE TRIGGER fail_import BEFORE INSERT ON "Tour" BEGIN SELECT RAISE(ABORT, 'test failure'); END`);
    try {
      assert.equal((await request(backup)).status, 500);
      assert.equal(await prisma.waypoint.count(), 1);
      assert.equal(await prisma.edge.count(), 0);
      assert.equal(await prisma.tour.count(), 0);
    } finally {
      await prisma.$executeRawUnsafe('DROP TRIGGER fail_import');
      await clear();
    }
  });
});
