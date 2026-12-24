import { test, expect, type APIRequestContext } from "@playwright/test";
import { join } from "node:path";
import { START_HERE_SEEN_KEY } from "../app/components/StartHere";
import type { Waypoint, WaypointEdge } from "../app/lib/types";
import { keepPositions } from "./keep-positions";

keepPositions(test);

type MapData = { waypoints: Waypoint[]; edges: WaypointEdge[] };

async function mapData(request: APIRequestContext): Promise<MapData> {
  const response = await request.get("/api/data");
  expect(response.ok()).toBeTruthy();
  return response.json();
}

function moved(data: MapData) {
  return {
    ...data,
    positions: data.waypoints.map((w) => ({
      id: w.id,
      position: { x: w.position.x + 120, y: w.position.y + 80 },
    })),
  };
}

function positions(data: MapData) {
  return data.waypoints
    .map((w) => ({ id: w.id, position: w.position }))
    .sort((a, b) => a.id.localeCompare(b.id));
}

test.describe("layout recovery", () => {
  const made: string[] = [];

  test.beforeEach(async ({ request, page }) => {
    await page.addInitScript(
      (key) => localStorage.setItem(key, "1"),
      START_HERE_SEEN_KEY,
    );
    for (const suffix of ["a", "b"]) {
      const id = `layout-${Date.now()}-${suffix}`;
      const response = await request.post("/api/waypoints", {
        data: {
          id,
          label: `Layout ${suffix}`,
          type: "Feature",
          position: { x: suffix === "a" ? 8000 : 8400, y: 8000 },
        },
      });
      expect(response.ok()).toBeTruthy();
      made.push(id);
    }
  });

  test.afterEach(async ({ request }) => {
    for (const id of made.splice(0))
      await request.delete(`/api/waypoints/${id}`);
  });

  test("saves all positions and restores them in a browser after reload", async ({
    request,
    page,
  }) => {
    const before = await mapData(request);
    const layout = moved(before);
    expect(
      (await request.post("/api/layout", { data: layout })).ok(),
    ).toBeTruthy();
    const afterLayout = await mapData(request);
    expect(positions(afterLayout)).toEqual(
      [...layout.positions].sort((a, b) => a.id.localeCompare(b.id)),
    );
    for (const id of made)
      expect(afterLayout.waypoints.find((w) => w.id === id)?.updatedAt).toBe(
        before.waypoints.find((w) => w.id === id)?.updatedAt,
      );

    await page.goto("/");
    await expect(
      page.getByRole("button", { name: "Undo layout" }),
    ).toBeVisible();
    await page.reload();
    await page.getByRole("button", { name: "Undo layout" }).click();
    await expect(page.getByRole("button", { name: "Undo layout" })).toHaveCount(
      0,
    );
    await expect
      .poll(async () => positions(await mapData(request)))
      .toEqual(positions(before));
    const afterUndo = await mapData(request);
    for (const id of made)
      expect(afterUndo.waypoints.find((w) => w.id === id)?.updatedAt).toBe(
        before.waypoints.find((w) => w.id === id)?.updatedAt,
      );
    expect((await (await request.get("/api/layout")).json()).available).toBe(
      false,
    );
  });

  test("rejects stale input and refuses to overwrite a later move", async ({
    request,
  }) => {
    const before = await mapData(request);
    const layout = moved(before);
    const first = before.waypoints.find((w) => w.id === made[0])!;
    const changed = { x: first.position.x + 1, y: first.position.y };
    expect(
      (
        await request.put(`/api/waypoints/${first.id}`, {
          data: { position: changed },
        })
      ).ok(),
    ).toBeTruthy();
    expect((await request.post("/api/layout", { data: layout })).status()).toBe(
      409,
    );
    expect(
      (await mapData(request)).waypoints.find((w) => w.id === first.id)
        ?.position,
    ).toEqual(changed);
    expect(
      (
        await request.put(`/api/waypoints/${first.id}`, {
          data: { position: first.position },
        })
      ).ok(),
    ).toBeTruthy();

    const edgeId = `${made[0]}-edge`;
    expect(
      (
        await request.post("/api/edges", {
          data: { id: edgeId, source: made[0], target: made[1] },
        })
      ).ok(),
    ).toBeTruthy();
    expect((await request.post("/api/layout", { data: layout })).status()).toBe(
      409,
    );
    expect((await request.delete(`/api/edges/${edgeId}`)).ok()).toBeTruthy();

    expect(
      (await request.post("/api/layout", { data: layout })).ok(),
    ).toBeTruthy();
    const applied = await mapData(request);
    expect(
      (
        await request.put(`/api/waypoints/${first.id}`, {
          data: { position: changed },
        })
      ).ok(),
    ).toBeTruthy();
    const conflict = await request.delete("/api/layout");
    expect(conflict.status()).toBe(409);
    expect(
      (await mapData(request)).waypoints.find((w) => w.id === first.id)
        ?.position,
    ).toEqual(changed);
    expect((await (await request.get("/api/layout")).json()).available).toBe(
      true,
    );

    const appliedPosition = applied.waypoints.find(
      (w) => w.id === first.id,
    )!.position;
    expect(
      (
        await request.put(`/api/waypoints/${first.id}`, {
          data: { position: appliedPosition },
        })
      ).ok(),
    ).toBeTruthy();
    expect((await request.delete("/api/layout")).ok()).toBeTruthy();
    expect(positions(await mapData(request))).toEqual(positions(before));
  });

  test("rolls back every position if a database update fails", async ({
    request,
  }) => {
    const before = await mapData(request);
    // Use the disposable Playwright database, not the development database.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { DatabaseSync } = require("node:sqlite") as {
      DatabaseSync: new (path: string) => {
        exec: (sql: string) => void;
        close: () => void;
      };
    };
    const dir = process.env.PLAYWRIGHT_TEST_DIR;
    if (!dir) throw new Error("Playwright test directory is not set.");
    const db = new DatabaseSync(join(dir, "test.db"));
    db.exec(
      `CREATE TRIGGER "fail_layout_test" BEFORE UPDATE OF "posX" ON "Waypoint" WHEN NEW."id" = '${made[1]}' BEGIN SELECT RAISE(ABORT, 'layout test failure'); END;`,
    );
    try {
      const response = await request.post("/api/layout", {
        data: moved(before),
      });
      expect(response.status()).toBe(500);
      expect(positions(await mapData(request))).toEqual(positions(before));
    } finally {
      db.exec('DROP TRIGGER "fail_layout_test";');
      db.close();
    }
  });

  test("does not apply two layouts based on the same map", async ({
    request,
  }) => {
    const before = await mapData(request);
    const layout = moved(before);
    const responses = await Promise.all([
      request.post("/api/layout", { data: layout }),
      request.post("/api/layout", { data: layout }),
    ]);
    expect(responses.filter((response) => response.ok())).toHaveLength(1);
    expect(responses.filter((response) => !response.ok())).toHaveLength(1);
    expect(positions(await mapData(request))).toEqual(
      [...layout.positions].sort((a, b) => a.id.localeCompare(b.id)),
    );
    expect((await request.delete("/api/layout")).ok()).toBeTruthy();
    expect(positions(await mapData(request))).toEqual(positions(before));
  });

  test("keeps only the recovery snapshot from the latest successful layout", async ({
    request,
  }) => {
    const before = await mapData(request);
    expect(
      (await request.post("/api/layout", { data: moved(before) })).ok(),
    ).toBeTruthy();
    const firstLayout = await mapData(request);
    expect(
      (await request.post("/api/layout", { data: moved(firstLayout) })).ok(),
    ).toBeTruthy();
    expect((await request.delete("/api/layout")).ok()).toBeTruthy();
    expect(positions(await mapData(request))).toEqual(positions(firstLayout));
    expect((await request.delete("/api/layout")).status()).toBe(409);
  });

  test("rejects incomplete or duplicate positions without changing the map", async ({
    request,
  }) => {
    const before = await mapData(request);
    const layout = moved(before);
    layout.positions[0] = layout.positions[1];
    expect((await request.post("/api/layout", { data: layout })).status()).toBe(
      400,
    );
    expect(positions(await mapData(request))).toEqual(positions(before));
  });

  test("waits for a pending drag save before attempting recovery", async ({
    page,
    request,
  }) => {
    const before = await mapData(request);
    expect(
      (await request.post("/api/layout", { data: moved(before) })).ok(),
    ).toBeTruthy();
    const applied = await mapData(request);
    await page.goto("/");
    const undo = page.getByRole("button", { name: "Undo layout" });
    await expect(undo).toBeVisible();
    const node = page.locator(".react-flow__node").first();
    await expect(node).toBeVisible();
    const id = await node.getAttribute("data-id");
    if (!id) throw new Error("Missing waypoint id.");

    let releaseSave: (() => void) | undefined;
    const saveGate = new Promise<void>((resolve) => {
      releaseSave = resolve;
    });
    let saveStarted = false;
    let saveAttempts = 0;
    let restoreAttempted = false;
    await page.route(`**/api/waypoints/${id}`, async (route) => {
      if (route.request().method() !== "PUT") return route.continue();
      saveAttempts++;
      saveStarted = true;
      if (saveAttempts === 1) {
        await saveGate;
        await route.fulfill({ status: 500, body: "Save failed" });
      } else {
        await route.continue();
      }
    });
    await page.route("**/api/layout", async (route) => {
      if (route.request().method() === "DELETE") restoreAttempted = true;
      await route.continue();
    });
    try {
      let box = await node.boundingBox();
      if (!box) throw new Error("Waypoint is not visible.");
      for (let i = 0; i < 8; i++) {
        box = await node.boundingBox();
        if (!box) throw new Error("Waypoint is not visible.");
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.wheel(0, -600);
      }
      await expect
        .poll(async () => (await node.boundingBox())?.width ?? 0)
        .toBeGreaterThan(30);
      box = await node.boundingBox();
      if (!box) throw new Error("Waypoint is not visible.");
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(
        box.x + box.width / 2 + 25,
        box.y + box.height / 2 + 25,
        { steps: 4 },
      );
      await page.mouse.up();
      await expect.poll(() => saveStarted).toBe(true);
      await undo.click();
      await expect(
        page.getByRole("button", { name: "Restoring layout…" }),
      ).toBeVisible();
      expect(restoreAttempted).toBe(false);
      releaseSave?.();
      await expect(
        page.getByText(/waypoint position could not be saved/i),
      ).toBeVisible();
      expect(restoreAttempted).toBe(false);
      await page.getByRole("button", { name: "Undo layout" }).click();
      await expect(page.getByText(/map's positions changed/i)).toBeVisible();
      expect(restoreAttempted).toBe(true);
      expect(saveAttempts).toBe(2);
    } finally {
      releaseSave?.();
      await page.unrouteAll({ behavior: "wait" });
    }

    const appliedPosition = applied.waypoints.find(
      (w) => w.id === id,
    )!.position;
    expect(
      (
        await request.put(`/api/waypoints/${id}`, {
          data: { position: appliedPosition },
        })
      ).ok(),
    ).toBeTruthy();
    expect((await request.delete("/api/layout")).ok()).toBeTruthy();
  });
});
