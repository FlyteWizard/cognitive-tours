import { test, expect, type APIRequestContext } from "@playwright/test";
import { arrangeMap, type WaypointSize } from "../app/lib/elk-layout";
import {
  INITIAL_EDGES,
  INITIAL_TOURS,
  INITIAL_WAYPOINTS,
} from "../app/lib/mock-data";
import { START_HERE_SEEN_KEY } from "../app/components/StartHere";
import type { Waypoint, WaypointEdge, Tour } from "../app/lib/types";
import { keepPositions } from "./keep-positions";

keepPositions(test);

type MapData = {
  waypoints: Waypoint[];
  edges: WaypointEdge[];
  tours: Tour[];
};

async function getMap(request: APIRequestContext): Promise<MapData> {
  const response = await request.get("/api/data");
  expect(response.ok()).toBeTruthy();
  return response.json();
}

function positions(waypoints: Waypoint[]) {
  return waypoints
    .map(({ id, position }) => ({ id, position }))
    .sort((a, b) => a.id.localeCompare(b.id));
}

function expectNoOverlap(
  nodes: { id: string; position: { x: number; y: number } }[],
  sizes: Map<string, WaypointSize>,
) {
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const a = nodes[i];
      const b = nodes[j];
      const aSize = sizes.get(a.id);
      const bSize = sizes.get(b.id);
      expect(aSize, `Missing size for ${a.id}`).toBeDefined();
      expect(bSize, `Missing size for ${b.id}`).toBeDefined();
      if (!aSize || !bSize) throw new Error("Missing waypoint size.");
      const separated =
        a.position.x + aSize.width <= b.position.x + 0.01 ||
        b.position.x + bSize.width <= a.position.x + 0.01 ||
        a.position.y + aSize.height <= b.position.y + 0.01 ||
        b.position.y + bSize.height <= a.position.y + 0.01;
      expect(separated, `${a.id} overlaps ${b.id}`).toBe(true);
    }
  }
}

test("the default map has room for every rendered waypoint", async ({
  page,
}) => {
  await page.addInitScript(
    (key) => localStorage.setItem(key, "1"),
    START_HERE_SEEN_KEY,
  );
  await page.route("**/api/data", (route) =>
    route.fulfill({
      json: {
        waypoints: INITIAL_WAYPOINTS,
        edges: INITIAL_EDGES,
        tours: INITIAL_TOURS,
      },
    }),
  );
  await page.goto("/");
  await expect(page.locator(".react-flow__node")).toHaveCount(
    INITIAL_WAYPOINTS.length,
  );
  await page.evaluate(() => document.fonts.ready);
  const measured = await page
    .locator("[data-layout-measure]")
    .evaluateAll((nodes) =>
      nodes.map((node) => {
        const element = node as HTMLElement;
        const bounds = element.getBoundingClientRect();
        return {
          id: element.dataset.layoutMeasure!,
          width: bounds.width,
          height: bounds.height,
        };
      }),
    );
  expectNoOverlap(
    INITIAL_WAYPOINTS,
    new Map(measured.map(({ id, width, height }) => [id, { width, height }])),
  );
});

test("ELK arranges connected, cyclic and disconnected waypoints without overlap", async () => {
  const waypoints: Waypoint[] = ["a", "b", "c", "d", "separate"].map((id) => ({
    id,
    label: id,
    type: "Feature",
    position: { x: 0, y: 0 },
  }));
  const edges: WaypointEdge[] = [
    { id: "a", source: "a", target: "b" },
    { id: "e2", source: "b", target: "c" },
    { id: "e3", source: "c", target: "b" },
    { id: "e4", source: "c", target: "d" },
  ];
  const sizes = new Map(
    waypoints.map((w, index) => [
      w.id,
      { width: 120 + index * 12, height: 55 + index * 15 },
    ]),
  );
  const arranged = await arrangeMap(waypoints, edges, sizes);
  expect(arranged).toHaveLength(waypoints.length);
  expectNoOverlap(arranged, sizes);
  expect(arranged.find((p) => p.id === "a")!.position.x).toBeLessThan(
    arranged.find((p) => p.id === "d")!.position.x,
  );
  expect(
    await arrangeMap([...waypoints].reverse(), [...edges].reverse(), sizes),
  ).toEqual(arranged);
  await expect(arrangeMap(waypoints, edges, new Map())).rejects.toThrow(
    "Could not measure every waypoint.",
  );
});

test("ELK removes a crossing in a simple connected graph", async () => {
  const waypoints: Waypoint[] = ["a", "b", "c", "d"].map((id, index) => ({
    id,
    label: id,
    type: "Feature",
    position: { x: index < 2 ? 0 : 400, y: (index % 2) * 120 },
  }));
  const edges: WaypointEdge[] = [
    { id: "one", source: "a", target: "d" },
    { id: "two", source: "b", target: "c" },
    { id: "three", source: "a", target: "c" },
  ];
  const sizes = new Map(
    waypoints.map((w) => [w.id, { width: 120, height: 60 }]),
  );
  const crosses = (
    nodes: { id: string; position: { x: number; y: number } }[],
  ) => {
    const byId = new Map(nodes.map((w) => [w.id, w.position]));
    const start = (id: string) => ({
      x: byId.get(id)!.x + 120,
      y: byId.get(id)!.y + 30,
    });
    const end = (id: string) => ({
      x: byId.get(id)!.x,
      y: byId.get(id)!.y + 30,
    });
    const side = (
      a: { x: number; y: number },
      b: { x: number; y: number },
      c: { x: number; y: number },
    ) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
    const [a, b, c, d] = [start("a"), end("d"), start("b"), end("c")];
    return (
      side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0
    );
  };
  expect(crosses(waypoints)).toBe(true);
  expect(crosses(await arrangeMap(waypoints, edges, sizes))).toBe(false);
});

test.describe("arrange the full map", () => {
  const made: string[] = [];
  const madeEdges: string[] = [];

  test.beforeEach(async ({ request, page }) => {
    await page.addInitScript(
      (key) => localStorage.setItem(key, "1"),
      START_HERE_SEEN_KEY,
    );
    const seed = Date.now();
    for (const [suffix, type, label] of [
      [
        "a",
        "Feature",
        "A long connected waypoint label that wraps across multiple lines",
      ],
      ["b", "Goal", "A filtered waypoint that still needs a layout"],
      ["c", "Feature", "An isolated waypoint"],
    ]) {
      const id = `elk-${seed}-${suffix}`;
      const response = await request.post("/api/waypoints", {
        data: {
          id,
          label,
          type,
          position: { x: 8000 + made.length * 300, y: 8000 },
        },
      });
      expect(response.ok()).toBeTruthy();
      made.push(id);
    }
    const edgeId = `elk-${seed}-edge`;
    expect(
      (
        await request.post("/api/edges", {
          data: {
            id: edgeId,
            source: made[0],
            target: made[1],
            label: "supports",
          },
        })
      ).ok(),
    ).toBeTruthy();
    madeEdges.push(edgeId);
  });

  test.afterEach(async ({ request }) => {
    for (const id of madeEdges.splice(0))
      await request.delete(`/api/edges/${id}`);
    for (const id of made.splice(0))
      await request.delete(`/api/waypoints/${id}`);
  });

  test("confirms, lays out hidden waypoints, saves, and undoes after reload", async ({
    page,
    request,
  }) => {
    await page.goto("/");
    const arrange = page.getByRole("button", { name: "Arrange map" });
    await expect(arrange).toBeVisible();
    const before = await getMap(request);
    await page.getByRole("button", { name: /Filter/ }).click();
    await page.getByRole("checkbox", { name: "Goal", exact: true }).uncheck();
    await expect(
      page.locator(`.react-flow__node[data-id="${made[1]}"]`),
    ).toHaveCount(0);

    await arrange.click();
    const dialog = page.getByRole("dialog", { name: "Arrange the full map?" });
    await expect(dialog).toContainText("including hidden");
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    expect(positions((await getMap(request)).waypoints)).toEqual(
      positions(before.waypoints),
    );

    await arrange.click();
    const saved = page.waitForResponse(
      (response) =>
        response.url().endsWith("/api/layout") &&
        response.request().method() === "POST",
    );
    await page.getByRole("button", { name: "Arrange and save" }).click();
    expect((await saved).ok()).toBeTruthy();
    await expect(
      page.getByRole("button", { name: "Undo layout" }),
    ).toBeVisible();
    const after = await getMap(request);
    expect(positions(after.waypoints)).not.toEqual(positions(before.waypoints));
    expect(after.edges).toEqual(before.edges);
    expect(after.tours).toEqual(before.tours);
    expect(after.waypoints.find((w) => w.id === made[1])!.position).not.toEqual(
      before.waypoints.find((w) => w.id === made[1])!.position,
    );
    const actual = await page
      .locator(".react-flow__node")
      .evaluateAll((nodes) =>
        nodes.map((node) => {
          const element = node as HTMLElement;
          return {
            id: element.dataset.id!,
            width: element.offsetWidth,
            height: element.offsetHeight,
          };
        }),
      );
    const measured = await page
      .locator("[data-layout-measure]")
      .evaluateAll((nodes) =>
        nodes.map((node) => {
          const element = node as HTMLElement;
          const bounds = element.getBoundingClientRect();
          return {
            id: element.dataset.layoutMeasure!,
            width: bounds.width,
            height: bounds.height,
          };
        }),
      );
    expectNoOverlap(
      after.waypoints,
      new Map(measured.map(({ id, width, height }) => [id, { width, height }])),
    );
    const measuredById = new Map(measured.map((node) => [node.id, node]));
    for (const node of actual) {
      const size = measuredById.get(node.id);
      expect(size).toBeDefined();
      expect(size!.width + 1).toBeGreaterThanOrEqual(node.width);
      expect(size!.height + 1).toBeGreaterThanOrEqual(node.height);
    }

    await page.reload();
    await page.getByRole("button", { name: "Undo layout" }).click();
    await expect
      .poll(async () => positions((await getMap(request)).waypoints))
      .toEqual(positions(before.waypoints));
  });

  test("reports a save conflict without changing the map", async ({
    page,
    request,
  }) => {
    await page.goto("/");
    const before = await getMap(request);
    await page.route("**/api/layout", async (route) => {
      if (route.request().method() === "POST") {
        await route.fulfill({ status: 409, json: { error: "Map changed" } });
      } else {
        await route.continue();
      }
    });
    await page.getByRole("button", { name: "Arrange map" }).click();
    await page.getByRole("button", { name: "Arrange and save" }).click();
    await expect(
      page.getByText("The map changed. Refresh it before arranging again."),
    ).toBeVisible();
    expect(positions((await getMap(request)).waypoints)).toEqual(
      positions(before.waypoints),
    );
  });

  test("waits for a pending waypoint move before calculating and saving", async ({
    page,
    request,
  }) => {
    await page.goto("/");
    const node = page.locator(".react-flow__node").first();
    await expect(node).toBeVisible();
    const id = await node.getAttribute("data-id");
    if (!id) throw new Error("Missing waypoint id.");
    let releaseMove: (() => void) | undefined;
    const moveGate = new Promise<void>((resolve) => {
      releaseMove = resolve;
    });
    let moveStarted = false;
    let layoutPosted = false;
    await page.route(`**/api/waypoints/${id}`, async (route) => {
      if (route.request().method() !== "PUT") return route.continue();
      moveStarted = true;
      await moveGate;
      await route.continue();
    });
    await page.route("**/api/layout", async (route) => {
      if (route.request().method() === "POST") layoutPosted = true;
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
        {
          steps: 4,
        },
      );
      await page.mouse.up();
      await expect.poll(() => moveStarted).toBe(true);

      await page.getByRole("button", { name: "Arrange map" }).click();
      await page.getByRole("button", { name: "Arrange and save" }).click();
      await expect(page.getByRole("status")).toContainText("Arranging");
      expect(layoutPosted).toBe(false);
      const saved = page.waitForResponse(
        (response) =>
          response.url().endsWith("/api/layout") &&
          response.request().method() === "POST",
      );
      releaseMove?.();
      expect((await saved).ok()).toBeTruthy();
      expect(layoutPosted).toBe(true);
      await expect(
        page.getByRole("button", { name: "Undo layout" }),
      ).toBeVisible();
      await page.getByRole("button", { name: "Undo layout" }).click();
      await expect(
        page.getByRole("button", { name: "Undo layout" }),
      ).toHaveCount(0);
    } finally {
      releaseMove?.();
      await page.unrouteAll({ behavior: "wait" });
    }
    expect((await getMap(request)).waypoints.some((w) => w.id === id)).toBe(
      true,
    );
  });
});
