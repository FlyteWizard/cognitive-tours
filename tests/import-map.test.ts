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

test('importing a map validates and writes atomically to an empty database', async t => {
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

  await t.test('rejects a map containing only a tour', async () => {
    await prisma.tour.create({ data: { id: 'existing', name: 'Existing', description: '' } });
    assert.equal((await request(backup)).status, 409);
    assert.equal(await prisma.waypoint.count(), 0);
    assert.equal(await prisma.tour.count(), 1);
    await clear();
  });

  await t.test('imports the complete backup and refuses a populated map', async () => {
    const response = await request(backup);
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.deepEqual(result, backup);
    assert.equal((await request(backup)).status, 409);
    assert.equal(await prisma.waypoint.count(), 2);
    await clear();
  });

  await t.test('rolls back earlier inserts if a later insert fails', async () => {
    await prisma.$executeRawUnsafe(`CREATE TRIGGER fail_import BEFORE INSERT ON "Tour" BEGIN SELECT RAISE(ABORT, 'test failure'); END`);
    try {
      assert.equal((await request(backup)).status, 500);
      assert.equal(await prisma.waypoint.count(), 0);
      assert.equal(await prisma.edge.count(), 0);
      assert.equal(await prisma.tour.count(), 0);
    } finally {
      await prisma.$executeRawUnsafe('DROP TRIGGER fail_import');
    }
  });
});
