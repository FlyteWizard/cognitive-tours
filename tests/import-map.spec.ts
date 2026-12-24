import { test, expect, type Locator } from "@playwright/test";
import { resolve } from "node:path";

async function expectVisibleFileFocus(input: Locator) {
  await input.focus();
  await expect(input).toBeFocused();
  const outline = await input.evaluate((element) => {
    const label = element.closest("label");
    if (!label) throw new Error("File input has no label");
    const style = getComputedStyle(label);
    return {
      style: style.outlineStyle,
      width: parseFloat(style.outlineWidth),
      offset: parseFloat(style.outlineOffset),
    };
  });
  expect(outline.style).toBe("solid");
  expect(outline.width).toBeGreaterThan(0);
  expect(outline.offset + outline.width).toBeLessThanOrEqual(0);
}

const map = {
  waypoints: [
    {
      id: "import-w1",
      label: "Imported feature",
      type: "Feature",
      position: { x: 0, y: 0 },
    },
    {
      id: "import-w2",
      label: "Imported goal",
      type: "Goal",
      position: { x: 200, y: 0 },
    },
  ],
  edges: [{ id: "import-e1", source: "import-w1", target: "import-w2" }],
  tours: [
    {
      id: "import-t1",
      name: "Imported tour",
      description: "",
      stops: [{ waypointId: "import-w1" }],
    },
  ],
};
const preview = {
  token: "preview-token",
  legacy: true,
  waypoints: { add: 2, skip: 0 },
  edges: { add: 1, skip: 0 },
  tours: { add: 1, skip: 0 },
  tourChanges: [],
};

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() =>
    localStorage.setItem("cognitive-tours:start-here-seen", "1"),
  );
  await page.route("**/api/data", (route) =>
    route.fulfill({ json: { waypoints: [], edges: [], tours: [] } }),
  );
});

test("previews a valid file and imports only after confirmation", async ({
  page,
}) => {
  let posts = 0;
  await page.route("**/api/import/preview", (route) =>
    route.fulfill({ json: preview }),
  );
  await page.route("**/api/import", (route) => {
    posts++;
    expect(route.request().postDataJSON()).toEqual({
      data: map,
      token: preview.token,
      replaceTourIds: [],
    });
    return route.fulfill({ json: { ...map, updatedTours: [] } });
  });
  await page.goto("/");
  const file = page.getByLabel(/Choose backup file|Change file/);
  await expectVisibleFileFocus(file);
  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser"),
    file.press("Enter"),
  ]);
  await chooser.setFiles({
    name: "invalid.json",
    mimeType: "application/json",
    buffer: Buffer.from("{"),
  });
  await expect(
    page.getByRole("alert").filter({ hasText: "The file is not valid JSON." }),
  ).toBeVisible();
  await expect(page.getByText("invalid.json")).toBeVisible();
  await expect(page.getByLabel("Change file")).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Import map" })).toHaveCount(0);
  await file.setInputFiles({
    name: "backup.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(map)),
  });
  await expect(page.getByRole("row", { name: "Waypoints 2 0" })).toBeVisible();
  await expect(page.getByRole("status")).toHaveText("Import preview ready.");
  await expect(
    page.getByText("New items will be added to your current map."),
  ).toBeVisible();
  await expect(page.getByText("backup.json")).toBeVisible();
  await expect(
    page.getByText(/Copies made before source tracking/),
  ).toBeVisible();
  expect(posts).toBe(0);
  await page.getByRole("button", { name: "Import map" }).click();
  await expect(
    page.locator(".react-flow__node", { hasText: "Imported feature" }),
  ).toBeVisible();
  expect(posts).toBe(1);
});

test("retries the same backup after a preview error", async ({ page }) => {
  let attempts = 0;
  await page.route("**/api/import/preview", (route) => {
    attempts++;
    return attempts === 1
      ? route.fulfill({ status: 500, json: { error: "Temporary failure" } })
      : route.fulfill({ json: preview });
  });
  await page.goto("/");
  const file = page.getByLabel(/Choose backup file|Change file/);
  const backup = resolve(__dirname, "fixtures/import-original.json");
  await file.setInputFiles(backup);
  const error = page.getByRole("alert").filter({ hasText: "HTTP 500" });
  await expect(error).toBeVisible();
  await expect(page.getByText("import-original.json")).toBeVisible();
  await file.setInputFiles(backup);
  await expect(page.getByRole("row", { name: "Waypoints 2 0" })).toBeVisible();
  await expect(error).toHaveCount(0);
  expect(attempts).toBe(2);
  await file.setInputFiles([]);
  await expect(page.getByText("import-original.json")).toBeVisible();
  await expect(page.getByRole("row", { name: "Waypoints 2 0" })).toBeVisible();
  expect(attempts).toBe(2);
});

test("previews skipped records without hiding existing waypoints", async ({
  page,
}) => {
  const existing = {
    waypoints: [
      {
        id: "existing",
        label: "Existing waypoint",
        type: "Goal",
        position: { x: 0, y: 0 },
      },
    ],
    edges: [],
    tours: [],
  };
  const imported = {
    waypoints: map.waypoints.map((w, index) => ({
      ...w,
      id: `copy-${index}`,
      position: { x: w.position.x + 300, y: w.position.y },
    })),
    edges: [{ id: "copy-edge", source: "copy-0", target: "copy-1" }],
    tours: [
      { ...map.tours[0], id: "copy-tour", stops: [{ waypointId: "copy-0" }] },
    ],
  };
  await page.addInitScript(() =>
    localStorage.setItem(
      "cognitiveTours.seen",
      JSON.stringify({ waypoints: [], stops: [] }),
    ),
  );
  await page.route("**/api/data", (route) => route.fulfill({ json: existing }));
  await page.route("**/api/import/preview", (route) =>
    route.fulfill({
      json: { ...preview, waypoints: { add: 1, skip: 1 } },
    }),
  );
  await page.route("**/api/import", (route) =>
    route.fulfill({ json: { ...imported, updatedTours: [] } }),
  );
  await page.goto("/");
  await expect(
    page.locator(".react-flow__node", { hasText: "Existing waypoint" }),
  ).toBeVisible();
  await expect(
    page
      .locator(".react-flow__node", { hasText: "Existing waypoint" })
      .locator("[data-new]"),
  ).toHaveAttribute("data-new", "true");
  const trigger = page.getByRole("button", { name: "Data", exact: true });
  const openImport = async () => {
    await trigger.click();
    await page.getByRole("button", { name: "Import backup" }).click();
  };
  await openImport();
  const dialog = page.getByRole("dialog", { name: "Import backup" });
  const picker = dialog.getByLabel("Choose backup file");
  await expect(picker).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(picker).toBeFocused();
  await trigger.evaluate((button: HTMLButtonElement) => button.focus());
  await expect(picker).toBeFocused();
  await expect(dialog).toContainText("Existing edits are kept");
  await expect(dialog.getByText("No file selected")).toBeVisible();
  await expectVisibleFileFocus(dialog.getByLabel("Choose backup file"));
  const cancel = dialog.getByRole("button", { name: "Cancel" });
  const importButton = dialog.getByRole("button", { name: "Import map" });
  await expect(importButton).toBeDisabled();
  const cancelBox = await cancel.boundingBox();
  const importBox = await importButton.boundingBox();
  expect(cancelBox).not.toBeNull();
  expect(importBox).not.toBeNull();
  expect(cancelBox!.y).toBe(importBox!.y);
  expect(cancelBox!.x).toBeLessThan(importBox!.x);
  await cancel.click();
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await openImport();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await openImport();
  await expect(importButton).toBeDisabled();
  await dialog.getByLabel("Choose backup file").setInputFiles({
    name: "backup.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(map)),
  });
  await expect(
    dialog.getByRole("row", { name: "Waypoints 1 1" }),
  ).toBeVisible();
  await expect(dialog.getByRole("status")).toHaveText("Import preview ready.");
  await expect(importButton).toBeEnabled();
  await importButton.focus();
  await page.keyboard.press("Tab");
  await expect(dialog.getByLabel("Change file")).toBeFocused();
  await dialog.getByRole("button", { name: "Import map" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await expect(
    page.locator(".react-flow__node", { hasText: "Existing waypoint" }),
  ).toBeVisible();
  await expect(
    page
      .locator(".react-flow__node", { hasText: "Existing waypoint" })
      .locator("[data-new]"),
  ).toHaveAttribute("data-new", "true");
  await expect(
    page.locator(".react-flow__node", { hasText: "Imported feature" }),
  ).toBeVisible();
  await expect(
    page.locator("#tour-select option", { hasText: "Imported tour" }),
  ).toHaveCount(1);
});

test("refreshes a stale preview before allowing another import", async ({
  page,
}) => {
  let previews = 0;
  await page.route("**/api/import/preview", (route) => {
    previews++;
    return route.fulfill({
      json:
        previews === 1
          ? preview
          : {
              token: "new-token",
              legacy: true,
              waypoints: { add: 0, skip: 2 },
              edges: { add: 0, skip: 1 },
              tours: { add: 0, skip: 1 },
              tourChanges: [],
            },
    });
  });
  await page.route("**/api/import", (route) =>
    route.fulfill({ status: 409, json: { error: "Changed" } }),
  );
  await page.goto("/");
  await page.getByLabel("Choose backup file").setInputFiles({
    name: "backup.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(map)),
  });
  await page.getByRole("button", { name: "Import map" }).click();
  await expect(
    page.getByRole("alert").filter({ hasText: "Review the updated preview" }),
  ).toBeVisible();
  await expect(page.getByRole("status")).toHaveText("Import preview ready.");
  await expect(page.getByRole("row", { name: "Waypoints 0 2" })).toBeVisible();
  await expect(page.getByText("Nothing new to import.")).toBeVisible();
  await expect(
    page.getByText("New items will be added to your current map."),
  ).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Import map" })).toBeDisabled();
});

test("wraps long tour names in the import review", async ({ page }) => {
  const name = "LongTourName".repeat(25);
  const version = { name, description: "", author: "", stops: [] };
  await page.setViewportSize({ width: 375, height: 800 });
  await page.route("**/api/data", (route) =>
    route.fulfill({
      json: { waypoints: [map.waypoints[0]], edges: [], tours: [] },
    }),
  );
  await page.route("**/api/import/preview", (route) =>
    route.fulfill({
      json: {
        ...preview,
        tourChanges: [{ sourceId: "tour", current: version, backup: version }],
      },
    }),
  );
  await page.goto("/");
  await page.getByRole("button", { name: "Data", exact: true }).click();
  await page.getByRole("button", { name: "Import backup" }).click();
  const dialog = page.getByRole("dialog", { name: "Import backup" });
  await dialog.getByLabel("Choose backup file").setInputFiles({
    name: "backup.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(map)),
  });
  const summary = dialog.locator("summary");
  await expect(summary).toContainText(name);
  expect(
    await summary.evaluate(
      (element) => element.scrollWidth <= element.clientWidth,
    ),
  ).toBe(true);
  await summary.click();
  for (const paragraph of await dialog.locator("details p").all()) {
    expect(
      await paragraph.evaluate(
        (element) => element.scrollWidth <= element.clientWidth,
      ),
    ).toBe(true);
  }
});

test("creates a waypoint when randomUUID is unavailable", async ({ page }) => {
  await page.addInitScript(() =>
    Object.defineProperty(crypto, "randomUUID", { value: undefined }),
  );
  let origin = "";
  await page.route("**/api/waypoints", (route) => {
    const waypoint = route.request().postDataJSON();
    origin = waypoint.origin;
    return route.fulfill({ json: waypoint });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Add first waypoint" }).click();
  await page.getByPlaceholder("Short descriptive title").fill("New waypoint");
  await page.locator(".fixed.inset-0.z-50 select").selectOption("Feature");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(
    page.locator(".react-flow__node", { hasText: "New waypoint" }),
  ).toBeVisible();
  await expect.poll(() => origin).toMatch(/^[a-f0-9]{32}$/);
});
