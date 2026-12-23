import { test, expect, type APIRequestContext } from "@playwright/test";
import { START_HERE_SEEN_KEY } from "../app/components/StartHere";
import { keepPositions } from "./keep-positions";

keepPositions(test);

test.beforeEach(async ({ page }) => {
  await page.addInitScript(
    (key) => localStorage.setItem(key, "1"),
    START_HERE_SEEN_KEY,
  );
});

const created: string[] = [];
const tours: string[] = [];

test.afterEach(async ({ request }) => {
  for (const id of tours.splice(0)) await request.delete(`/api/tours/${id}`);
  for (const id of created.splice(0))
    await request.delete(`/api/waypoints/${id}`);
});

async function addWaypoint(
  request: APIRequestContext,
  fields: { description?: string; notes?: string },
) {
  const id = `w-inplace-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const label = `In Place ${id.slice(-6)}`;
  const res = await request.post("/api/waypoints", {
    data: {
      id,
      label,
      type: "Feature",
      ...fields,
      position: { x: -3000 - created.length * 300, y: -3000 },
    },
  });
  expect(res.ok()).toBeTruthy();
  created.push(id);
  return { id, label };
}

async function show(page: import("@playwright/test").Page, label: string) {
  await page.getByPlaceholder("Search…").fill(label);
  const panel = page.getByTestId("about-this-waypoint");
  await expect(panel.getByRole("heading", { name: label })).toBeVisible();
  return panel;
}

test("edit a description in the panel; it is saved", async ({
  page,
  request,
}) => {
  const { id, label } = await addWaypoint(request, {
    description: "Old words.",
  });
  await page.goto("/");
  const panel = await show(page, label);

  await panel.getByTestId("waypoint-description").click();
  const box = panel.getByRole("textbox", { name: "Description" });
  await expect(box).toHaveValue("Old words.");
  await box.fill("New words, written in place.");
  await panel.getByRole("button", { name: "Save", exact: true }).click();
  await expect(panel.getByTestId("waypoint-description")).toHaveText(
    "New words, written in place.",
  );

  await expect
    .poll(async () => {
      const { waypoints } = await (await request.get("/api/data")).json();
      return waypoints.find((w: { id: string }) => w.id === id)?.description;
    })
    .toBe("New words, written in place.");
});

test("Escape cancels an edit; Ctrl-Enter saves notes; an empty waypoint offers Add", async ({
  page,
  request,
}) => {
  const { id, label } = await addWaypoint(request, { description: "Kept." });
  await page.goto("/");
  const panel = await show(page, label);

  await panel.getByTestId("waypoint-description").click();
  await panel.getByRole("textbox", { name: "Description" }).fill("Not kept");
  await page.keyboard.press("Escape");
  await expect(panel.getByTestId("waypoint-description")).toHaveText("Kept.");

  const addNotes = panel.getByRole("button", { name: "Add notes" });
  await expect(addNotes.locator("svg")).toHaveAttribute("aria-hidden", "true");
  await addNotes.click();
  await panel.getByRole("textbox", { name: "Notes" }).fill("A note.");
  await page.keyboard.press("Control+Enter");
  await expect(panel.getByTestId("waypoint-notes")).toBeVisible();
  await expect
    .poll(async () => {
      const { waypoints } = await (await request.get("/api/data")).json();
      return waypoints.find((w: { id: string }) => w.id === id)?.notes;
    })
    .toBe("A note.");
});

test("empty waypoint offers an accessible Add description action", async ({
  page,
  request,
}) => {
  const { label } = await addWaypoint(request, {});
  await page.goto("/");
  const panel = await show(page, label);
  const addDescription = panel.getByRole("button", {
    name: "Add a description",
  });

  await expect(addDescription.locator("svg")).toHaveAttribute(
    "aria-hidden",
    "true",
  );
  await addDescription.click();
  await expect(
    panel.getByRole("textbox", { name: "Description" }),
  ).toBeVisible();
});

test("leaving a stop with unsaved words asks; Keep editing stays, Escape never leaves the tour", async ({
  page,
  request,
}) => {
  const a = await addWaypoint(request, { description: "First stop." });
  const b = await addWaypoint(request, { description: "Second stop." });
  const tourId = `t-inplace-${Date.now()}`;
  const tourName = `In Place Tour ${tourId.slice(-6)}`;
  await request.post("/api/tours", {
    data: {
      id: tourId,
      name: tourName,
      description: "",
      stops: [{ waypointId: a.id }, { waypointId: b.id }],
    },
  });
  tours.push(tourId);

  await page.goto("/");
  await page.getByLabel("Tour:").selectOption({ label: tourName });
  const panel = page.getByTestId("about-this-waypoint");
  await panel.getByTestId("waypoint-description").click();
  await panel
    .getByRole("textbox", { name: "Description" })
    .fill("Half-written");

  await page
    .getByTestId("tour-bubble")
    .getByRole("button", { name: "Next →" })
    .click();
  const question = page.getByRole("alertdialog");
  await expect(question).toContainText("Save your changes?");
  await question.getByRole("button", { name: "Keep editing" }).click();
  await expect(panel.getByRole("textbox", { name: "Description" })).toHaveValue(
    "Half-written",
  );
  await expect(page.getByText("Stop 1 of 2")).toBeVisible();

  // Escape in the box cancels the edit and keeps the tour.
  await panel.getByRole("textbox", { name: "Description" }).press("Escape");
  await expect(panel.getByTestId("waypoint-description")).toHaveText(
    "First stop.",
  );
  await expect(page.getByLabel("Tour:")).not.toHaveValue("");

  // Save from the question saves and moves on.
  await panel.getByTestId("waypoint-description").click();
  await panel
    .getByRole("textbox", { name: "Description" })
    .fill("Finished words.");
  await page
    .getByTestId("tour-bubble")
    .getByRole("button", { name: "Next →" })
    .click();
  await question.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Stop 2 of 2")).toBeVisible();
  await expect
    .poll(async () => {
      const { waypoints } = await (await request.get("/api/data")).json();
      return waypoints.find((w: { id: string }) => w.id === a.id)?.description;
    })
    .toBe("Finished words.");
});
