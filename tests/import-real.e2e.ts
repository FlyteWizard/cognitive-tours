import { test, expect } from "@playwright/test";
import { resolve } from "node:path";
import type { MapData } from "../app/lib/import-map";

const original = resolve(__dirname, "fixtures/import-original.json");
const expanded = resolve(__dirname, "fixtures/import-expanded.json");

test("imports, reviews and replaces tours through the real application", async ({
  page,
  request,
}) => {
  test.setTimeout(60_000);
  for (const path of [
    "/api/data",
    "/api/import",
    "/api/import/preview",
    "/api/waypoints/prewarm",
    "/api/tours/prewarm",
  ]) {
    expect(
      (await request.fetch(path, { method: "OPTIONS" })).ok(),
    ).toBeTruthy();
  }
  await page.addInitScript(() =>
    localStorage.setItem("cognitive-tours:start-here-seen", "1"),
  );
  await page.goto("/");

  const input = page.getByLabel(/Choose backup file|Change file/);
  await input.setInputFiles({
    name: "invalid.json",
    mimeType: "application/json",
    buffer: Buffer.from("{"),
  });
  await expect(
    page.getByRole("alert").filter({ hasText: "The file is not valid JSON." }),
  ).toBeVisible();
  await input.setInputFiles(original);
  await expect(page.getByRole("row", { name: "Waypoints 2 0" })).toBeVisible();
  await expect(page.getByRole("row", { name: "Links 1 0" })).toBeVisible();
  await expect(page.getByRole("row", { name: "Tours 1 0" })).toBeVisible();
  expect(
    ((await (await request.get("/api/data")).json()) as MapData).waypoints,
  ).toHaveLength(0);
  await page.getByRole("button", { name: "Import map" }).click();
  await expect(
    page.locator(".react-flow__node", { hasText: "Import test feature" }),
  ).toBeVisible();

  await page
    .locator(".react-flow__node", { hasText: "Import test feature" })
    .click();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page
    .getByPlaceholder("What is this waypoint about?")
    .fill("Edited locally");
  const saved = page.waitForResponse(
    (response) =>
      response.url().includes("/api/waypoints/") &&
      response.request().method() === "PUT" &&
      response.ok(),
  );
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await saved;

  await page.getByRole("button", { name: "Data", exact: true }).click();
  await page.getByRole("button", { name: "Import backup" }).click();
  const dialog = page.getByRole("dialog", { name: "Import backup" });
  const initialWidth = (await dialog.boundingBox())!.width;
  await dialog.getByLabel("Choose backup file").setInputFiles(expanded);
  await expect(
    dialog.getByRole("row", { name: "Waypoints 1 2" }),
  ).toBeVisible();
  await expect(dialog.getByRole("row", { name: "Links 1 1" })).toBeVisible();
  await expect(dialog.getByRole("row", { name: "Tours 1 1" })).toBeVisible();
  await dialog.getByRole("button", { name: "Import map" }).click();
  await expect(dialog).toHaveCount(0);
  await page.reload();
  await expect(
    page.locator(".react-flow__node", { hasText: "Import test addition" }),
  ).toBeVisible();

  const response = await request.get("/api/data");
  expect(response.ok()).toBeTruthy();
  const data = (await response.json()) as MapData;
  expect(data.waypoints).toHaveLength(3);
  expect(data.edges).toHaveLength(2);
  expect(data.tours).toHaveLength(2);
  const feature = data.waypoints.find((w) => w.origin === "test-origin-w1");
  const addition = data.waypoints.find((w) => w.origin === "test-origin-w3");
  expect(feature?.description).toBe("Edited locally");
  expect(data.edges.find((e) => e.origin === "test-origin-e2")).toMatchObject({
    source: feature?.id,
    target: addition?.id,
  });
  expect(data.tours.find((t) => t.origin === "test-origin-t1")).toMatchObject({
    description: "Original tour",
    stops: [{ waypointId: feature?.id, narrative: "Original narrative" }],
  });
  expect(
    data.tours
      .find((t) => t.origin === "test-origin-t2")
      ?.stops.map((s) => s.waypointId),
  ).toEqual([feature?.id, addition?.id]);

  await page.getByRole("button", { name: "Data", exact: true }).click();
  await page.getByRole("button", { name: "Import backup" }).click();
  await dialog.getByLabel("Choose backup file").setInputFiles(expanded);
  await expect(
    dialog.getByRole("row", { name: "Waypoints 0 3" }),
  ).toBeVisible();
  await expect(dialog.getByRole("row", { name: "Links 0 2" })).toBeVisible();
  await expect(dialog.getByRole("row", { name: "Tours 0 2" })).toBeVisible();
  await expect(
    dialog.getByText(
      "No new items to import; changed tours are available to review.",
    ),
  ).toBeVisible();
  expect((await dialog.boundingBox())!.width).toBeGreaterThan(initialWidth);
  await expect(
    dialog.getByRole("button", { name: "Import map" }),
  ).toBeDisabled();

  const review = dialog.getByText("Review tour: Import test tour");
  await review.click();
  await expect(dialog.getByText("Original narrative")).toBeVisible();
  await expect(dialog.getByText("Changed source narrative")).toBeVisible();
  const replace = dialog.getByLabel("Replace this tour with the backup");
  await expect(replace).not.toBeChecked();
  await review.focus();
  await page.keyboard.press("Tab");
  await expect(replace).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  await replace.check();
  await expect(dialog.getByRole("row", { name: "Tours 0 2" })).toBeVisible();
  await expect(
    dialog.getByText("1 already-present tour selected for replacement."),
  ).toBeVisible();
  const concurrent = await request.put(
    `/api/tours/${data.tours.find((t) => t.origin === "test-origin-t1")?.id}`,
    {
      data: { description: "Concurrent tour edit" },
    },
  );
  expect(concurrent.ok()).toBeTruthy();
  await dialog.getByRole("button", { name: "Import map" }).click();
  await expect(dialog.getByRole("alert")).toContainText(
    "Review the updated preview",
  );
  await expect(replace).not.toBeChecked();
  await expect(dialog.getByText("Concurrent tour edit")).toBeVisible();
  await replace.check();
  await dialog.getByRole("button", { name: "Import map" }).click();
  await expect(dialog).toHaveCount(0);
  const finalResponse = await request.get("/api/data");
  expect(finalResponse.ok()).toBeTruthy();
  const finalData = (await finalResponse.json()) as MapData;
  expect(
    finalData.waypoints.find((w) => w.origin === "test-origin-w1")?.description,
  ).toBe("Edited locally");
  expect(
    finalData.tours.find((t) => t.origin === "test-origin-t1"),
  ).toMatchObject({
    id: data.tours.find((t) => t.origin === "test-origin-t1")?.id,
    description: "Changed source tour",
    stops: [
      { waypointId: feature?.id, narrative: "Changed source narrative" },
      { waypointId: addition?.id },
    ],
  });
  await page.getByLabel("Tour:").selectOption({ label: "Import test tour" });
  await expect(page.getByText("Changed source narrative")).toBeVisible();
});
