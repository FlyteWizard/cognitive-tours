import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

test("layout transactions work with the production libSQL adapter", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "cognitive-tours-layout-libsql-"));
  const url = `file:${join(dir, "test.db")}`;
  const setup = spawnSync("npx", ["prisma", "migrate", "deploy"], {
    env: { ...process.env, NODE_ENV: "development", DATABASE_URL: url },
    encoding: "utf8",
  });
  if (setup.status !== 0) {
    rmSync(dir, { recursive: true, force: true });
    assert.fail(setup.stderr || setup.stdout);
  }
  Object.assign(process.env, {
    NODE_ENV: "production",
    TURSO_DATABASE_URL: url,
    EDIT_PASSCODE: "",
  });
  const { prisma } = await import("../app/lib/db");
  t.after(async () => {
    await prisma.$disconnect();
    rmSync(dir, { recursive: true, force: true });
  });
  const { POST, DELETE } = await import("../app/api/layout/route");
  const { toWaypoint } = await import("../app/lib/db-mappers");
  await prisma.waypoint.createMany({
    data: [
      { id: "one", label: "One", type: "Feature", posX: 1, posY: 2 },
      { id: "two", label: "Two", type: "Feature", posX: 3, posY: 4 },
    ],
  });
  const waypoints = (await prisma.waypoint.findMany()).map(toWaypoint);
  const positions = waypoints.map((w) => ({
    id: w.id,
    position: { x: w.position.x + 10, y: w.position.y + 10 },
  }));
  const response = await POST(
    new Request("http://localhost/api/layout", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ waypoints, edges: [], positions }),
    }),
  );
  assert.equal(response.status, 200);
  const restored = await DELETE(
    new Request("http://localhost/api/layout", { method: "DELETE" }),
  );
  assert.equal(restored.status, 200);
  assert.deepEqual(
    (await prisma.waypoint.findMany()).map(toWaypoint),
    waypoints,
  );
  const apply = () =>
    POST(
      new Request("http://localhost/api/layout", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ waypoints, edges: [], positions }),
      }),
    );
  const simultaneous = await Promise.all([apply(), apply()]);
  assert.equal(
    simultaneous.filter((result) => result.status === 200).length,
    1,
  );
  assert.equal(
    simultaneous.filter((result) => result.status === 409).length,
    1,
  );
  assert.equal(
    (
      await DELETE(
        new Request("http://localhost/api/layout", { method: "DELETE" }),
      )
    ).status,
    200,
  );

  const { PUT: updateWaypoint } =
    await import("../app/api/waypoints/[id]/route");
  const update = (data: object) =>
    updateWaypoint(
      new Request("http://localhost/api/waypoints/one", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(data),
      }),
      { params: Promise.resolve({ id: "one" }) },
    );
  const edited = await update({ author: "Author" });
  assert.equal(edited.status, 200);
  const metadata = await edited.json();
  assert.equal(metadata.author, "Author");
  assert.ok(metadata.updatedAt);
  const unchanged = await update({ author: "Author" });
  assert.equal(unchanged.status, 200);
  assert.equal((await unchanged.json()).updatedAt, metadata.updatedAt);
  const moved = await update({ position: { x: 8, y: 9 } });
  assert.equal((await moved.json()).updatedAt, metadata.updatedAt);
});
