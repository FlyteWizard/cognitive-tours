import { test, expect } from "@playwright/test";
import * as fs from "fs";
import {
  generateFullMapMarkdown,
  generateTourMarkdown,
} from "../app/lib/tour-markdown";
import type { Tour, Waypoint } from "../app/lib/types";
import {
  githubFileLink,
  isLinkPath,
  linkLabel,
  normalizeGitHubRepo,
} from "../app/lib/repo";
import { vscodeLink } from "../app/lib/code-folder";
import { getSites } from "../app/lib/sites";
import {
  parseSiteColor,
  parseSiteNotice,
  pickStartHereTourId,
} from "../app/lib/project";
import { resetPlan } from "../app/api/reset-nightly/reset";
import {
  EDIT_PASSCODE_HEADER,
  editAllowed,
  requireEditPasscode,
} from "../app/lib/edit-passcode";
import { START_HERE_SEEN_KEY } from "../app/components/StartHere";
import { startInRepoCommand } from "../app/components/ClaudeCodePanel";
import { keepPositions } from "./keep-positions";

keepPositions(test);

// The Start here walkthrough opens on a first visit; these tests are about
// everything else, so mark it as seen (tests/start-here.spec.ts covers it).
test.beforeEach(async ({ page }) => {
  await page.addInitScript(
    (key) => localStorage.setItem(key, "1"),
    START_HERE_SEEN_KEY,
  );
});

/**
 * A point on screen in map coordinates, from the map's current pan and zoom.
 * Placement tests compare in map coordinates because the map zooms to a new
 * waypoint as it's saved, so its position on screen moves.
 */
async function toMap(
  page: import("@playwright/test").Page,
  p: { x: number; y: number },
) {
  const pane = (await page.locator(".react-flow__pane").boundingBox())!;
  const style = (await page
    .locator(".react-flow__viewport")
    .getAttribute("style"))!;
  const [, tx, ty, k] = style
    .match(/translate\(([-\d.]+)px, ([-\d.]+)px\) scale\(([\d.]+)\)/)!
    .map(Number);
  return { x: (p.x - pane.x - tx) / k, y: (p.y - pane.y - ty) / k, zoom: k };
}

/** Wait until the map has stopped moving (it pans to a waypoint you just saved). */
async function mapSettled(page: import("@playwright/test").Page) {
  const style = () =>
    page.locator(".react-flow__viewport").getAttribute("style");
  let last = await style();
  for (let i = 0; i < 20; i++) {
    await page.waitForTimeout(150);
    const now = await style();
    if (now === last) return;
    last = now;
  }
}

async function clickEmptyCanvas(page: import("@playwright/test").Page) {
  const pane = page.locator(".react-flow__pane");
  const box = await pane.boundingBox();
  if (!box) throw new Error("graph pane not found");

  const point = await page.evaluate(
    ({ x, y, w, h }) => {
      for (let fy = 0.1; fy < 0.9; fy += 0.1) {
        for (let fx = 0.1; fx < 0.9; fx += 0.1) {
          const px = x + w * fx;
          const py = y + h * fy;
          if (
            document
              .elementFromPoint(px, py)
              ?.classList.contains("react-flow__pane")
          ) {
            return { px, py };
          }
        }
      }
      return null;
    },
    { x: box.x, y: box.y, w: box.width, h: box.height },
  );
  if (!point) throw new Error("no empty canvas point found");
  await page.mouse.click(point.px, point.py);
}

/** The saved centre of a waypoint, by label (nodes are up to 180 x 60). */
async function savedCentre(
  request: import("@playwright/test").APIRequestContext,
  label: string,
) {
  const { waypoints } = await (await request.get("/api/data")).json();
  const w = waypoints.find((x: { label: string }) => x.label === label);
  return { x: w.position.x + 90, y: w.position.y + 30 };
}

test.describe("create a waypoint", () => {
  let waypointLabel: string;

  test.afterEach(async ({ request }) => {
    const { waypoints } = await (await request.get("/api/data")).json();
    const wp = waypoints.find(
      (w: { label: string }) => w.label === waypointLabel,
    );
    if (wp) await request.delete(`/api/waypoints/${wp.id}`);
  });

  test("connection label prompt is named, modal, and dismissible with Escape", async ({
    page,
  }) => {
    await page.goto("/");
    const nodes = page.locator(".react-flow__node");
    await expect(nodes.nth(1)).toBeVisible();
    await nodes
      .nth(0)
      .locator(".react-flow__handle.source")
      .dragTo(nodes.nth(1).locator(".react-flow__handle.target"));

    const dialog = page.getByRole("dialog", {
      name: "Add a label to this connection",
    });
    const label = dialog.getByRole("textbox", { name: "Label (optional)" });
    await expect(label).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  });

  test("create a waypoint", async ({ page }) => {
    waypointLabel = `Playwright Test Waypoint ${Date.now()}`;
    await page.goto("/");
    const addButton = page.getByTestId("panel-add-waypoint");
    await addButton.click();
    const form = page.locator(".fixed.inset-0.z-50");
    const dialog = form.getByRole("dialog", { name: "Add waypoint" });
    const title = dialog.getByRole("textbox", { name: "Title" });
    await expect(dialog.getByText("* Required")).toBeVisible();
    await expect(dialog.locator('label[for="waypoint-title"]')).toContainText(
      "*",
    );
    await expect(dialog.locator('label[for="waypoint-type"]')).toContainText(
      "*",
    );
    await expect(title).toBeFocused();
    await expect(title).toHaveAttribute("required", "");
    await title.fill(waypointLabel);
    const typeSelect = dialog.getByRole("combobox", { name: "Type" });
    await expect(typeSelect).toHaveAttribute("required", "");
    await expect(typeSelect).toHaveClass(/focus-visible:outline-2/);
    await expect(form.getByTestId("waypoint-type-chevron")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
    await typeSelect.selectOption("Feature");
    await dialog.getByRole("textbox", { name: "Author" }).fill("Test author");
    await dialog.getByRole("button", { name: "Save" }).click();
    const node = page.locator(".react-flow__node").getByText(waypointLabel);
    await expect(node).toBeVisible();
    await node.click();
    const panel = page.getByTestId("about-this-waypoint");
    await expect(panel.getByTestId("waypoint-byline")).toContainText(
      "By Test author",
    );
    await expect(panel.getByTestId("waypoint-byline")).toContainText("Updated");
    await panel.getByRole("button", { name: "Edit", exact: true }).click();
    const edit = page.getByRole("dialog", { name: "Edit waypoint" });
    await edit.getByRole("textbox", { name: "Author" }).fill("");
    await edit.getByRole("button", { name: "Save" }).click();
    await expect(panel.getByTestId("waypoint-byline")).not.toContainText(
      "By Test author",
    );
  });

  test("submits on Enter and confirms discarding unsaved changes", async ({
    page,
  }) => {
    waypointLabel = `Playwright Keyboard Waypoint ${Date.now()}`;
    await page.goto("/");
    const addButton = page.getByTestId("panel-add-waypoint");
    await addButton.click();
    let dialog = page.getByRole("dialog", { name: "Add waypoint" });
    const title = dialog.getByRole("textbox", { name: "Title" });
    await title.fill(waypointLabel);
    await dialog
      .getByRole("combobox", { name: "Type" })
      .selectOption("Feature");
    await title.press("Enter");
    await expect(
      page.locator(".react-flow__node").getByText(waypointLabel),
    ).toBeVisible();

    await addButton.click();
    dialog = page.getByRole("dialog", { name: "Add waypoint" });
    const draftTitle = dialog.getByRole("textbox", { name: "Title" });
    await draftTitle.fill("Unsaved waypoint");
    await page.keyboard.press("Escape");
    const discardDialog = page.getByRole("alertdialog", {
      name: "Discard your changes?",
    });
    await expect(
      discardDialog.getByRole("button", { name: "Keep editing" }),
    ).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(
      discardDialog.getByRole("button", { name: "Discard" }),
    ).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(
      discardDialog.getByRole("button", { name: "Keep editing" }),
    ).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(draftTitle).toBeFocused();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Discard" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(addButton).toBeFocused();
  });

  test("a new waypoint appears where the cursor was on the map", async ({
    page,
    request,
  }) => {
    waypointLabel = `Playwright Cursor Waypoint ${Date.now()}`;
    await page.goto("/");
    await expect(page.locator(".react-flow__node").first()).toBeVisible();
    const viewport = page.locator(".react-flow__viewport");
    await expect
      .poll(async () => {
        const before = await viewport.getAttribute("style");
        await page.waitForTimeout(500);
        return before === (await viewport.getAttribute("style"));
      })
      .toBe(true);

    const cursor = await page.evaluate(() => {
      const pane = document.querySelector<HTMLElement>(".react-flow__pane");
      const viewport = document.querySelector<HTMLElement>(
        ".react-flow__viewport",
      );
      if (!pane || !viewport) throw new Error("Map is not ready.");
      const bounds = pane.getBoundingClientRect();
      const zoom = new DOMMatrix(getComputedStyle(viewport).transform).a;
      const nodes = Array.from(
        document.querySelectorAll<HTMLElement>(".react-flow__node"),
        (node) => node.getBoundingClientRect(),
      );
      const width = 180 * zoom;
      const height = 60 * zoom;
      for (
        let y = bounds.top + 16 + height / 2;
        y < bounds.bottom - 16 - height / 2;
        y += 20
      ) {
        for (
          let x = bounds.left + 16 + width / 2;
          x < bounds.right - 16 - width / 2;
          x += 20
        ) {
          if (document.elementFromPoint(x, y) !== pane) continue;
          const left = x - width / 2;
          const top = y - height / 2;
          const clear = nodes.every(
            (node) =>
              (left + width + 8 < node.left ||
                left - 8 > node.right ||
                top + height + 8 < node.top ||
                top - 8 > node.bottom) &&
              (Math.abs(node.left - left) >= width / 2 ||
                Math.abs(node.top - top) >= height),
          );
          if (clear) return { x, y };
        }
      }
      throw new Error("No unclamped, unoccupied point on the map.");
    });
    await page.mouse.move(cursor.x, cursor.y);
    const expected = await toMap(page, cursor);
    // The waypoint panel's button, outside the map, so the last position the
    // map saw is the one above.
    await page.getByTestId("panel-add-waypoint").click();
    const form = page.locator(".fixed.inset-0.z-50");
    await form.getByPlaceholder("Short descriptive title").fill(waypointLabel);
    await form.locator("select").selectOption("Feature");
    const saved = page.waitForResponse(
      (response) =>
        response.url().endsWith("/api/waypoints") &&
        response.request().method() === "POST",
    );
    await form.getByRole("button", { name: "Save" }).click();
    expect((await saved).ok()).toBe(true);

    await expect(
      page.locator(".react-flow__node", { hasText: waypointLabel }),
    ).toBeVisible();
    const got = await savedCentre(request, waypointLabel);
    expect(Math.abs(got.x - expected.x)).toBeLessThan(5);
    expect(Math.abs(got.y - expected.y)).toBeLessThan(5);
  });

  test("a waypoint you create glows and is centred, through a click, until its Description field is clicked", async ({
    page,
  }) => {
    waypointLabel = `Playwright Glow Waypoint ${Date.now()}`;
    await page.goto("/");
    await page.getByTestId("panel-add-waypoint").click();
    const form = page.locator(".fixed.inset-0.z-50");
    await form.getByPlaceholder("Short descriptive title").fill(waypointLabel);
    await form.locator("select").selectOption("Feature");
    await form.getByRole("button", { name: "Save" }).click();

    const node = page.locator(".react-flow__node", { hasText: waypointLabel });
    await expect(node.locator("[data-new]")).toHaveAttribute(
      "data-new",
      "true",
    );
    // Centred: the map zooms to it (animated, so poll).
    const pane = (await page.locator(".react-flow__pane").boundingBox())!;
    await expect
      .poll(
        async () => {
          const b = (await node.boundingBox())!;
          return (
            Math.abs(b.x + b.width / 2 - (pane.x + pane.width / 2)) +
            Math.abs(b.y + b.height / 2 - (pane.y + pane.height / 2))
          );
        },
        { timeout: 5000 },
      )
      .toBeLessThan(40);

    // A click (selecting it) and opening the form don't clear the glow;
    // clicking into Description does, as for a skill's new waypoint.
    await node.click();
    await expect(node.locator("[data-new]")).toHaveAttribute(
      "data-new",
      "true",
    );
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    const description = page.getByPlaceholder("What is this waypoint about?");
    await expect(description).toBeVisible();
    await expect(node.locator("[data-new]")).toHaveAttribute(
      "data-new",
      "true",
    );
    await description.click();
    await page.keyboard.press("Escape");
    await expect(description).toHaveCount(0);
    await expect(node.locator("[data-new]")).toHaveCount(0);
  });

  test("a waypoint you create with a description has no glow", async ({
    page,
  }) => {
    waypointLabel = `Playwright Described Waypoint ${Date.now()}`;
    await page.goto("/");
    await page.getByTestId("panel-add-waypoint").click();
    const form = page.locator(".fixed.inset-0.z-50");
    await form.getByPlaceholder("Short descriptive title").fill(waypointLabel);
    await form.locator("select").selectOption("Feature");
    await form
      .getByPlaceholder("What is this waypoint about?")
      .fill("Already described.");
    await form.getByRole("button", { name: "Save" }).click();

    const node = page.locator(".react-flow__node", { hasText: waypointLabel });
    await expect(node).toBeVisible();
    await expect(node.locator("[data-new]")).toHaveCount(0);
  });

  test("a new waypoint from the canvas button goes where you last clicked on the map", async ({
    page,
    request,
  }) => {
    waypointLabel = `Playwright Click Waypoint ${Date.now()}`;
    await page.goto("/");
    const pane = (await page.locator(".react-flow__pane").boundingBox())!;
    // An empty spot on the map, away from the top-right controls.
    const click = await page.evaluate(
      ({ x, y, w, h }) => {
        for (let fy = 0.3; fy < 0.9; fy += 0.05) {
          for (let fx = 0.1; fx < 0.6; fx += 0.05) {
            const px = x + w * fx,
              py = y + h * fy;
            if (
              document
                .elementFromPoint(px, py)
                ?.classList.contains("react-flow__pane")
            )
              return { x: px, y: py };
          }
        }
        return null;
      },
      { x: pane.x, y: pane.y, w: pane.width, h: pane.height },
    );
    if (!click) throw new Error("no empty canvas point found");
    await page.mouse.click(click.x, click.y);
    const expected = await toMap(page, click);
    // The collapsed panel puts the button on the canvas.
    await page.getByTitle("Collapse waypoint panel").click();
    await page.getByTestId("canvas-add-waypoint").click();
    const form = page.locator(".fixed.inset-0.z-50");
    await form.getByPlaceholder("Short descriptive title").fill(waypointLabel);
    await form.locator("select").selectOption("Feature");
    await form.getByRole("button", { name: "Save" }).click();

    await expect(
      page.locator(".react-flow__node", { hasText: waypointLabel }),
    ).toBeVisible();
    const got = await savedCentre(request, waypointLabel);
    expect(Math.abs(got.x - expected.x)).toBeLessThan(180);
    expect(Math.abs(got.y - expected.y)).toBeLessThan(90);
  });
});

test.describe("double-click a waypoint", () => {
  let label: string;

  test.afterEach(async ({ request }) => {
    const { waypoints } = await (await request.get("/api/data")).json();
    const wp = waypoints.find((w: { label: string }) => w.label === label);
    if (wp) await request.delete(`/api/waypoints/${wp.id}`);
  });

  test("double-clicking a node opens its edit form, without zooming", async ({
    page,
  }) => {
    label = `Waypoint To Double-Click ${Date.now()}`;
    await page.goto("/");
    await page.getByTestId("panel-add-waypoint").click();
    const form = page.locator(".fixed.inset-0.z-50");
    await form.getByPlaceholder("Short descriptive title").fill(label);
    await form.locator("select").selectOption("Feature");
    const saved = page.waitForResponse(
      (r) =>
        r.url().endsWith("/api/waypoints") && r.request().method() === "POST",
    );
    await form.getByRole("button", { name: "Save" }).click();
    await saved;
    await expect(form).not.toBeVisible();

    // A double-click zoom doubles the scale; the map's own re-fit after a
    // save changes it far less.
    const scale = async () =>
      Number(
        (await page
          .locator(".react-flow__viewport")
          .getAttribute("style"))!.match(/scale\(([\d.]+)\)/)![1],
      );
    const node = page.locator(".react-flow__node", { hasText: label });
    await expect(node).toBeVisible();
    await mapSettled(page);
    const before = await scale();
    // Clicked like a person: Playwright's own dblclick() sends the second
    // click at once, and selecting a node makes React Flow hide it for one
    // frame while it re-measures, so that second click would miss.
    const box = (await node.boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.click(x, y);
    await page.waitForTimeout(120);
    await page.mouse.click(x, y, { clickCount: 2 });
    await expect(form).toBeVisible();
    await expect(form.getByPlaceholder("Short descriptive title")).toHaveValue(
      label,
    );
    expect(Math.abs((await scale()) / before - 1)).toBeLessThan(0.5);
  });
});

test.describe("delete a waypoint", () => {
  test.afterEach(async ({ request }) => {
    const { waypoints } = await (await request.get("/api/data")).json();
    const wp = waypoints.find(
      (w: { label: string }) => w.label === "Waypoint To Delete",
    );
    if (wp) await request.delete(`/api/waypoints/${wp.id}`);
  });

  test("delete a waypoint", async ({ page }) => {
    await page.goto("/");
    await page.getByTestId("panel-add-waypoint").click();
    const form = page.locator(".fixed.inset-0.z-50");
    await form
      .getByPlaceholder("Short descriptive title")
      .fill("Waypoint To Delete");
    await form.locator("select").selectOption("Feature");
    await form.getByRole("button", { name: "Save" }).click();
    await page
      .locator(".react-flow__node")
      .getByText("Waypoint To Delete")
      .click();
    await page.getByRole("button", { name: "Delete" }).click();
    // Gone from the map (the Undo toast still names it).
    await expect(
      page.locator(".react-flow__node", { hasText: "Waypoint To Delete" }),
    ).toHaveCount(0);
  });
});

test("tour navigation increments step counter", async ({ page }) => {
  await page.goto("/");
  await page
    .getByLabel("Tour:")
    .selectOption({ label: "New Developer Orientation" });
  await expect(page.getByText(/Stop 1 of/)).toBeVisible();
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await expect(page.getByText(/Stop 2 of/)).toBeVisible();
});

test.describe("docent mode", () => {
  let keyboardTourName: string | null = null;

  test.afterEach(async ({ request }) => {
    const { tours } = await (await request.get("/api/data")).json();
    for (const name of ["Docent Test Tour", keyboardTourName].filter(
      (value): value is string => value !== null,
    )) {
      const tour = tours.find((t: { name: string }) => t.name === name);
      if (tour) await request.delete(`/api/tours/${tour.id}`);
    }
    keyboardTourName = null;
  });

  test("docent mode shows amber narrative bar for stops with narrative", async ({
    page,
  }) => {
    const narrative = "Docent test narrative for Playwright.";
    await page.goto("/");

    // Create a tour with a narrative on the first stop
    const newTourButton = page.getByRole("button", { name: "New tour" });
    await expect(newTourButton.locator("svg")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
    await newTourButton.click();
    const modal = page.getByRole("dialog", { name: "New Tour" });
    const name = modal.getByRole("textbox", { name: "Name" });
    await expect(modal.getByText("* Required")).toBeVisible();
    await expect(modal.locator('label[for="tour-name"]')).toContainText("*");
    await expect(name).toHaveAttribute("required", "");
    await expect(
      modal.getByRole("textbox", { name: "Description" }),
    ).toBeVisible();
    await expect(name).toBeFocused();
    await name.fill("Docent Test Tour");
    await page.keyboard.press("Shift+Tab");
    await expect(modal.getByRole("button", { name: "Save" })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(name).toBeFocused();
    await modal
      .locator("select")
      .filter({ hasText: "Add a waypoint" })
      .selectOption({ index: 1 });
    await modal
      .getByPlaceholder("Narrative for this stop (optional)")
      .fill(narrative);
    await modal.getByRole("button", { name: "Save" }).click();

    // Activate the tour
    await page.getByLabel("Tour:").selectOption({ label: "Docent Test Tour" });

    // Amber narrative bar should be visible with the stop's narrative
    const bar = page.getByTestId("docent-narrative-bar");
    await expect(bar).toBeVisible();
    await expect(bar).toContainText(narrative);
  });

  test("tour name is labeled, required, and submits on Enter", async ({
    page,
  }) => {
    keyboardTourName = `Keyboard Submit Tour ${Date.now()}`;
    await page.goto("/");
    await page.getByRole("button", { name: "New tour" }).click();
    const dialog = page.getByRole("dialog", { name: "New Tour" });
    const name = dialog.getByRole("textbox", { name: "Name" });
    await expect(name).toHaveAttribute("required", "");
    await name.fill(keyboardTourName);
    await name.press("Enter");
    await expect(
      page.getByLabel("Tour:").locator("option", { hasText: keyboardTourName }),
    ).toHaveCount(1);
  });
});

test("each graph node shows its type icon beside the type name", async ({
  page,
}) => {
  await page.goto("/");
  const nodes = page.locator(".react-flow__node");
  await expect(nodes.first()).toBeVisible();
  const count = Math.min(await nodes.count(), 5);
  for (let i = 0; i < count; i++) {
    const node = nodes.nth(i);
    const icon = node.locator("svg[data-waypoint-icon]");
    await expect(icon).toHaveCount(1);
    await expect(icon).toHaveAttribute("aria-hidden", "true");
    // The icon matches the type name the node shows as text.
    const type = await icon.getAttribute("data-waypoint-icon");
    await expect(node.getByText(type!, { exact: true })).toBeVisible();
  }
});

test.describe("compact tour header", () => {
  const longWord = "LongName".repeat(30);
  const longDescription = `A long description ${"details ".repeat(80)}${longWord}`;
  const responsiveDescription =
    "A meaningful tour description with enough words to wrap on a narrow screen.";
  const waypoint = {
    id: "header-waypoint",
    label: "Header test waypoint",
    type: "Feature",
    position: { x: 0, y: 0 },
  };
  const tours = [
    { id: "short", name: "Short tour", description: "Brief." },
    {
      id: "responsive",
      name: "Responsive tour",
      description: responsiveDescription,
    },
    { id: "long", name: "Long tour", description: longDescription },
    { id: "other", name: "Other tour", description: longDescription },
    { id: "unbroken", name: longWord, description: longWord },
  ].map((tour) => ({
    ...tour,
    stops: [{ waypointId: waypoint.id }],
  }));

  test.beforeEach(async ({ page }) => {
    await page.route("**/api/data", (route) =>
      route.fulfill({ json: { waypoints: [waypoint], edges: [], tours } }),
    );
    await page.goto("/");
  });

  for (const width of [375, 1280]) {
    test(`limits and expands long descriptions at ${width}px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.getByLabel("Tour:").selectOption("short");
      const header = page.getByTestId("tour-header");
      await expect(header.getByText("Brief.")).toBeVisible();
      expect((await header.boundingBox())!.height).toBeLessThanOrEqual(76);
      expect(
        await header.evaluate((element) => getComputedStyle(element).textAlign),
      ).toBe("left");
      await expect(
        header.getByRole("button", { name: "Show more" }),
      ).toHaveCount(0);

      await page.getByLabel("Tour:").selectOption("long");
      const description = header.locator("p");
      const expand = header.getByRole("button", { name: "Show more" });
      await expect(expand).toHaveAttribute("aria-expanded", "false");
      expect(
        await description.evaluate((element) => {
          const lineHeight = parseFloat(getComputedStyle(element).lineHeight);
          return (
            element.clientHeight <= lineHeight * 2 + 1 &&
            element.scrollHeight > element.clientHeight
          );
        }),
      ).toBe(true);
      await expand.focus();
      await page.keyboard.press("Enter");
      const collapse = header.getByRole("button", { name: "Show less" });
      await expect(collapse).toHaveAttribute("aria-expanded", "true");
      await expect(description).toHaveText(longDescription);
      await description.focus();
      await page.keyboard.press("End");
      await expect
        .poll(() =>
          description.evaluate(
            (element) =>
              element.scrollTop + element.clientHeight >=
              element.scrollHeight - 1,
          ),
        )
        .toBe(true);
      await expect(collapse).toBeInViewport();
      expect(
        await header.evaluate(
          (element) =>
            element.clientHeight <=
            element.parentElement!.clientHeight * 0.4 + 1,
        ),
      ).toBe(true);
      await collapse.click();
      await expect(
        header.getByRole("button", { name: "Show more" }),
      ).toHaveAttribute("aria-expanded", "false");
      await header.getByRole("button", { name: "Show more" }).click();
      await page.getByLabel("Tour:").selectOption("other");
      await expect(
        header.getByRole("button", { name: "Show more" }),
      ).toHaveAttribute("aria-expanded", "false");
    });
  }

  test("updates the expand control when the available width changes", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.getByLabel("Tour:").selectOption("responsive");
    const header = page.getByTestId("tour-header");
    await expect(header.getByRole("button", { name: "Show more" })).toHaveCount(
      0,
    );
    await page.setViewportSize({ width: 375, height: 800 });
    await expect(
      header.getByRole("button", { name: "Show more" }),
    ).toBeVisible();
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(header.getByRole("button", { name: "Show more" })).toHaveCount(
      0,
    );
  });

  test("wraps unbroken tour text in graph and Markdown views", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 800 });
    await page.getByLabel("Tour:").selectOption("unbroken");
    const header = page.getByTestId("tour-header");
    for (const element of [header.locator("h2"), header.locator("p")]) {
      expect(
        await element.evaluate((el) => el.scrollWidth <= el.clientWidth),
      ).toBe(true);
    }
    await page.getByRole("button", { name: "Markdown view" }).click();
    const heading = page.getByRole("heading", { name: longWord, level: 1 });
    const description = page.getByText(`Tour Description: ${longWord}`);
    for (const element of [heading, description]) {
      expect(
        await element.evaluate((el) => el.scrollWidth <= el.clientWidth),
      ).toBe(true);
    }
  });
});

test.describe("tour editor bridges", () => {
  test("each narrative box names the stop it leads to, and follows a reorder", async ({
    page,
  }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "New tour" }).click();
    const modal = page.locator(".fixed.inset-0.z-50");
    await modal.getByPlaceholder("Tour name").fill("Bridge Test Tour");
    const picker = modal.getByRole("combobox", {
      name: "Add waypoint to tour",
    });
    await expect(picker).toHaveClass(/focus-visible:outline-2/);
    await expect(
      modal.getByTestId("tour-add-waypoint-chevron"),
    ).toHaveAttribute("aria-hidden", "true");
    await picker.selectOption({ index: 1 });
    await picker.selectOption({ index: 2 });

    const stops = modal.getByTestId("tour-editor-stop");
    await expect(stops).toHaveCount(2);
    const label = async (i: number) =>
      (await stops.nth(i).locator("span.truncate").innerText())
        .replace(/^Stop \d+: /, "")
        .trim();
    const first = await label(0);
    const second = await label(1);
    const headings = modal.getByTestId("tour-editor-bridge-heading");
    await expect(headings.nth(0)).toHaveText(`→ to stop 2: ${second}`);
    await expect(headings.nth(1)).toHaveText("Closing words (optional)");

    const moveUp = stops.nth(0).getByRole("button", {
      name: "Move stop up",
    });
    const moveDown = stops.nth(0).getByRole("button", {
      name: "Move stop down",
    });
    await expect(moveUp).toBeDisabled();
    await expect(moveDown.locator("svg")).toHaveAttribute(
      "aria-hidden",
      "true",
    );

    // Moving stop 1 down swaps them; the heading under the new stop 1
    // now leads to the old stop 1.
    await moveDown.click();
    await expect(headings.nth(0)).toHaveText(`→ to stop 2: ${first}`);
    await expect(
      stops.nth(1).getByRole("button", { name: "Move stop down" }),
    ).toBeDisabled();
    await stops.nth(1).getByRole("button", { name: "Move stop up" }).click();
    await expect(headings.nth(0)).toHaveText(`→ to stop 2: ${second}`);

    const removeStop = stops.nth(1).getByRole("button", {
      name: "Remove stop",
    });
    await expect(removeStop.locator("svg")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
    await removeStop.click();
    await expect(stops).toHaveCount(1);

    // Nothing is saved: the editor is cancelled, and the changes discarded.
    await modal.getByRole("button", { name: "Cancel" }).click();
    await modal
      .getByRole("alertdialog")
      .getByRole("button", { name: "Discard" })
      .click();
    await expect(modal).toHaveCount(0);
  });
});

test.describe("tour editor asks before losing work", () => {
  const tourName = "Safe Delete Test Tour";

  test.afterEach(async ({ request }) => {
    const { tours } = await (await request.get("/api/data")).json();
    for (const t of tours.filter(
      (t: { name: string }) => t.name === tourName,
    )) {
      await request.delete(`/api/tours/${t.id}`);
    }
  });

  test("tour editor wraps long waypoint and tour names", async ({ page }) => {
    const longName = "LongName".repeat(30);
    const waypoints = [
      {
        id: "long-w1",
        label: "First waypoint",
        type: "Feature",
        description: longName,
        position: { x: 0, y: 0 },
      },
      {
        id: "long-w2",
        label: longName,
        type: "Goal",
        position: { x: 250, y: 0 },
      },
    ];
    await page.setViewportSize({ width: 375, height: 800 });
    await page.route("**/api/data", (route) =>
      route.fulfill({
        json: {
          waypoints,
          edges: [],
          tours: [
            {
              id: "long-tour",
              name: longName,
              description: "",
              stops: waypoints.map(({ id }) => ({ waypointId: id })),
            },
          ],
        },
      }),
    );
    await page.goto("/");
    await page.getByLabel("Tour:").selectOption("long-tour");
    await page.getByRole("button", { name: "Edit tour" }).click();
    const editor = page.locator(".fixed.inset-0.z-50");
    await editor.getByRole("button", { name: "Show description" }).click();
    const description = editor.getByText(longName, { exact: true }).first();
    const bridge = editor.getByTestId("tour-editor-bridge-heading").first();
    for (const element of [description, bridge]) {
      expect(
        await element.evaluate((el) => el.scrollWidth <= el.clientWidth),
      ).toBe(true);
    }
    await editor.getByRole("button", { name: "Delete tour" }).click();
    const question = editor.getByRole("alertdialog");
    const text = question.locator("p");
    expect(await text.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
      true,
    );
    expect(
      await question.evaluate((el) => el.getBoundingClientRect().right),
    ).toBeLessThanOrEqual(375);
  });

  async function makeTour(
    request: import("@playwright/test").APIRequestContext,
  ) {
    const { waypoints } = await (await request.get("/api/data")).json();
    const id = `t-safe-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const res = await request.post("/api/tours", {
      data: {
        id,
        name: tourName,
        description: "",
        stops: [
          { waypointId: waypoints[0].id, narrative: "First words" },
          { waypointId: waypoints[1].id, narrative: "Second words" },
        ],
      },
    });
    expect(res.ok()).toBeTruthy();
    return id;
  }

  async function openEditor(page: import("@playwright/test").Page) {
    await page.goto("/");
    await page.getByLabel("Tour:").selectOption({ label: tourName });
    await page.getByRole("button", { name: "Edit tour" }).click();
    const modal = page.locator(".fixed.inset-0.z-50");
    await expect(modal.getByPlaceholder("Tour name")).toHaveValue(tourName);
    return modal;
  }

  test("Delete tour asks first; Keep tour keeps it, Delete deletes it", async ({
    page,
    request,
  }) => {
    const id = await makeTour(request);
    const modal = await openEditor(page);

    await modal.getByRole("button", { name: "Delete tour" }).click();
    const question = modal.getByRole("alertdialog");
    await expect(question).toContainText(
      `Delete the tour “${tourName}” and its 2 stop narratives? This can't be undone.`,
    );
    await question.getByRole("button", { name: "Keep tour" }).click();
    await expect(question).toHaveCount(0);
    await expect(modal.getByPlaceholder("Tour name")).toBeVisible();
    let { tours } = await (await request.get("/api/data")).json();
    expect(tours.some((t: { id: string }) => t.id === id)).toBe(true);

    await modal.getByRole("button", { name: "Delete tour" }).click();
    await modal
      .getByRole("alertdialog")
      .getByRole("button", { name: "Delete", exact: true })
      .click();
    await expect(modal).toHaveCount(0);
    await expect
      .poll(async () => {
        ({ tours } = await (await request.get("/api/data")).json());
        return tours.some((t: { id: string }) => t.id === id);
      })
      .toBe(false);
  });

  test("Cancel or Escape after a change asks; Keep editing keeps the text", async ({
    page,
    request,
  }) => {
    await makeTour(request);
    const modal = await openEditor(page);
    const narrative = modal
      .getByTestId("tour-editor-stop")
      .first()
      .locator("textarea");
    await narrative.fill("Changed words");

    await modal.getByRole("button", { name: "Cancel" }).click();
    const question = modal.getByRole("alertdialog");
    await expect(question).toContainText("Discard your changes?");
    await question.getByRole("button", { name: "Keep editing" }).click();
    await expect(narrative).toHaveValue("Changed words");

    // Escape asks too, Escape again means keep editing, and the tour stays active.
    await page.keyboard.press("Escape");
    await expect(question).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(question).toHaveCount(0);
    await expect(narrative).toHaveValue("Changed words");

    await page.keyboard.press("Escape");
    await question.getByRole("button", { name: "Discard" }).click();
    await expect(modal).toHaveCount(0);
    await expect(page.getByLabel("Tour:")).toHaveValue(/.+/);
    const { tours } = await (await request.get("/api/data")).json();
    const tour = tours.find((t: { name: string }) => t.name === tourName);
    expect(tour.stops[0].narrative).toBe("First words");
  });

  test("Cancel with no changes closes without asking", async ({
    page,
    request,
  }) => {
    await makeTour(request);
    const modal = await openEditor(page);
    await modal.getByRole("button", { name: "Cancel" }).click();
    await expect(modal).toHaveCount(0);
  });
});

test.describe("tour author and updated date", () => {
  test.afterEach(async ({ request }) => {
    const { tours } = await (await request.get("/api/data")).json();
    const tour = tours.find(
      (t: { name: string }) => t.name === "Author Test Tour",
    );
    if (tour) await request.delete(`/api/tours/${tour.id}`);
  });

  test("markdown view shows the tour author and updated date after reload", async ({
    page,
    request,
  }) => {
    await page.goto("/");

    await page.getByRole("button", { name: "New tour" }).click();
    const modal = page.locator(".fixed.inset-0.z-50");
    await modal.getByPlaceholder("Tour name").fill("Author Test Tour");
    await modal.getByLabel("Author").fill("Playwright Author");
    await modal.getByRole("button", { name: "Save" }).click();

    // The server stores the author and sets the timestamps.
    await expect(async () => {
      const { tours } = await (await request.get("/api/data")).json();
      const saved = tours.find(
        (t: { name: string }) => t.name === "Author Test Tour",
      );
      expect(saved?.author).toBe("Playwright Author");
      expect(saved?.updatedAt).toBeTruthy();
    }).toPass();

    // Reload so the byline comes from the database, not optimistic state.
    await page.reload();
    await page.getByLabel("Tour:").selectOption({ label: "Author Test Tour" });
    await page.getByRole("button", { name: "Markdown view" }).click();

    const byline = page.getByTestId("tour-byline");
    await expect(byline).toContainText("By Playwright Author");
    await expect(byline).toContainText("Updated");
  });
});

test.describe("add waypoint while a tour has collapsed the panel", () => {
  const tourName = "Collapsed Panel Tour";
  const waypointLabel = "Added From Canvas";

  test.afterEach(async ({ request }) => {
    const { tours, waypoints } = await (await request.get("/api/data")).json();
    const tour = tours.find((t: { name: string }) => t.name === tourName);
    if (tour) await request.delete(`/api/tours/${tour.id}`);
    const wp = waypoints.find(
      (w: { label: string }) => w.label === waypointLabel,
    );
    if (wp) await request.delete(`/api/waypoints/${wp.id}`);
  });

  test("Add waypoint stays reachable during a tour and with the panel collapsed", async ({
    page,
  }) => {
    await page.goto("/");

    await page.getByRole("button", { name: "New tour" }).click();
    const modal = page.locator(".fixed.inset-0.z-50");
    await modal.getByPlaceholder("Tour name").fill(tourName);
    await modal
      .locator("select")
      .filter({ hasText: "Add a waypoint" })
      .selectOption({ index: 1 });
    await modal.getByRole("button", { name: "Save" }).click();

    // During a tour the one right-hand panel shows the current stop.
    await page.getByLabel("Tour:").selectOption({ label: tourName });
    const panel = page.getByTestId("about-this-waypoint");
    await expect(
      panel.getByRole("heading", { name: "About this waypoint" }),
    ).toBeVisible();
    await expect(
      panel.getByRole("button", { name: "Edit", exact: true }),
    ).toBeVisible();
    const addWaypointButton = panel.getByRole("button", {
      name: "Add waypoint",
    });
    await expect(addWaypointButton).toBeVisible();
    await expect(addWaypointButton.locator("svg")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
    await expect(page.getByTestId("canvas-add-waypoint")).toHaveCount(0);

    await page.getByTitle("Collapse waypoint panel").click();
    await expect(page.getByTestId("panel-add-waypoint")).toHaveCount(0);
    await page.getByTestId("canvas-add-waypoint").click();
    const form = page.locator(".fixed.inset-0.z-50");
    await form.getByPlaceholder("Short descriptive title").fill(waypointLabel);
    await form.locator("select").selectOption("Feature");
    await form.getByRole("button", { name: "Save" }).click();
    await expect(
      page.locator(".react-flow__node").getByText(waypointLabel),
    ).toBeAttached();
  });
});

test("filter panel closes when clicking the graph canvas", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /^Filter/ }).click();
  const selectAll = page.getByRole("button", { name: "Select all" });
  await expect(selectAll).toBeVisible();

  // Blank canvas, away from nodes and the top-right overlay.
  const pane = page.locator(".react-flow__pane");
  const box = await pane.boundingBox();
  if (!box) throw new Error("graph pane not found");
  // Find a point on the empty pane itself (not a node, edge or control).
  const point = await page.evaluate(
    ({ x, y, w, h }) => {
      for (let fy = 0.1; fy < 0.9; fy += 0.1) {
        for (let fx = 0.1; fx < 0.9; fx += 0.1) {
          const px = x + w * fx,
            py = y + h * fy;
          if (
            document
              .elementFromPoint(px, py)
              ?.classList.contains("react-flow__pane")
          )
            return { px, py };
        }
      }
      return null;
    },
    { x: box.x, y: box.y, w: box.width, h: box.height },
  );
  if (!point) throw new Error("no empty canvas point found");
  await page.mouse.click(point.px, point.py);

  await expect(selectAll).not.toBeVisible();
});

test.describe("tour stop focus", () => {
  const tourName = "Focus Test Tour";

  test.afterEach(async ({ request }) => {
    const { tours } = await (await request.get("/api/data")).json();
    const tour = tours.find((t: { name: string }) => t.name === tourName);
    if (tour) await request.delete(`/api/tours/${tour.id}`);
  });

  test("Next centers and spotlights the current stop; overview shows the whole tour", async ({
    page,
  }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "New tour" }).click();
    const modal = page.locator(".fixed.inset-0.z-50");
    await modal.getByPlaceholder("Tour name").fill(tourName);
    const picker = modal
      .locator("select")
      .filter({ hasText: "Add a waypoint" });
    // Two stops far apart in the alphabetical list, so likely far apart on the map.
    await picker.selectOption({ index: 1 });
    const optionCount = await picker.locator("option").count();
    await picker.selectOption({ index: optionCount - 1 });
    await modal.getByRole("button", { name: "Save" }).click();

    await page.getByLabel("Tour:").selectOption({ label: tourName });
    await page.getByRole("button", { name: "Next", exact: true }).click();

    const pane = page.locator(".react-flow__pane");
    const current = page.locator('[data-current-stop="true"]');
    await expect(current).toHaveCount(1);

    const centred = async () => {
      const p = (await pane.boundingBox())!;
      const n = (await current.boundingBox())!;
      const dx = Math.abs(n.x + n.width / 2 - (p.x + p.width / 2)) / p.width;
      // The stop sits a fifth of the pane above the middle, leaving room
      // below it for its speech bubble.
      const dy =
        Math.abs(n.y + n.height / 2 - (p.y + p.height * 0.3)) / p.height;
      return dx < 0.15 && dy < 0.15;
    };
    await expect.poll(centred).toBe(true);

    // Overview fits every stop inside the pane.
    await page.getByRole("button", { name: "Show whole tour" }).click();
    // Tour stops are the nodes not dimmed to 0.2 (current stop and other stops).
    const stops = page.locator(
      '.react-flow__node:not([style*="opacity: 0.2"])',
    );
    await expect
      .poll(async () => {
        const p = (await pane.boundingBox())!;
        for (const box of await Promise.all(
          (await stops.all()).map((s) => s.boundingBox()),
        )) {
          if (!box) return false;
          if (
            box.x < p.x ||
            box.y < p.y ||
            box.x + box.width > p.x + p.width ||
            box.y + box.height > p.y + p.height
          )
            return false;
        }
        return true;
      })
      .toBe(true);

    await page.getByRole("button", { name: "Back to stop" }).click();
    await expect.poll(centred).toBe(true);
  });
});

test.describe("tour live indicators", () => {
  const tourName = "Live Indicator Tour";

  test.afterEach(async ({ request }) => {
    const { tours } = await (await request.get("/api/data")).json();
    const tour = tours.find((t: { name: string }) => t.name === tourName);
    if (tour) await request.delete(`/api/tours/${tour.id}`);
  });

  test("green selector, and Exit tour in the top bar during a tour (on the bubble only at the last stop)", async ({
    page,
  }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "New tour" }).click();
    const modal = page.locator(".fixed.inset-0.z-50");
    await modal.getByPlaceholder("Tour name").fill(tourName);
    await modal
      .locator("select")
      .filter({ hasText: "Add a waypoint" })
      .selectOption({ index: 1 });
    await modal.getByRole("button", { name: "Save" }).click();

    const selector = page.getByLabel("Tour:");
    const topbarExit = page.getByTestId("topbar-exit-tour");
    const bubble = page.getByTestId("tour-bubble");

    await expect(topbarExit).toHaveCount(0);
    await selector.selectOption({ label: tourName });
    await expect(selector).toHaveClass(/border-green-700/);
    await expect(bubble).toBeVisible();
    await expect(topbarExit).toBeVisible();

    await topbarExit.click();
    await expect(selector).toHaveValue("");
    await expect(selector).not.toHaveClass(/border-green-700/);
    await expect(topbarExit).toHaveCount(0);

    // Markdown view has no bubble; the top bar still offers Exit.
    await selector.selectOption({ label: tourName });
    await page.getByRole("button", { name: "Markdown view" }).click();
    await topbarExit.click();
    await expect(selector).toHaveValue("");
  });
});

test.describe("brand header layout", () => {
  test("stays compact on desktop and fits a phone viewport", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    const header = page.getByTestId("app-header");
    const heading = header.getByRole("heading", { name: "Cognitive Tours" });
    const actions = header.getByTestId("app-header-actions");
    await expect(heading).toBeVisible();
    await expect(page.getByRole("button", { name: "Intro" })).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Claude Code skills" }),
    ).toBeVisible();

    const desktopHeight = await header.evaluate(
      (element) => element.getBoundingClientRect().height,
    );
    expect(desktopHeight).toBeLessThan(100);
    const headingBounds = await heading.boundingBox();
    const actionBounds = await actions.boundingBox();
    expect(headingBounds).not.toBeNull();
    expect(actionBounds).not.toBeNull();
    if (!headingBounds || !actionBounds) {
      throw new Error("Brand header elements are not measurable.");
    }
    expect(actionBounds.x).toBeGreaterThan(
      headingBounds.x + headingBounds.width,
    );

    await page.setViewportSize({ width: 390, height: 844 });
    await expect
      .poll(() =>
        header.evaluate(
          (element) => element.scrollWidth <= element.clientWidth,
        ),
      )
      .toBe(true);
    const mobileHeadingBounds = await heading.boundingBox();
    const mobileTaglineBounds = await header
      .getByText("Understanding as a Deliverable")
      .boundingBox();
    const mobileActionBounds = await actions.boundingBox();
    expect(mobileHeadingBounds).not.toBeNull();
    expect(mobileTaglineBounds).not.toBeNull();
    expect(mobileActionBounds).not.toBeNull();
    if (!mobileHeadingBounds || !mobileTaglineBounds || !mobileActionBounds) {
      throw new Error("Mobile brand header elements are not measurable.");
    }
    expect(mobileTaglineBounds.y).toBeGreaterThan(mobileHeadingBounds.y);
    expect(mobileActionBounds.y).toBeGreaterThan(mobileTaglineBounds.y);
    await expect(page.getByRole("button", { name: "Intro" })).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Claude Code skills" }),
    ).toBeVisible();
  });

  test("keeps the configured repository link and header actions within the viewport", async ({
    page,
  }) => {
    const repoUrl = "https://github.com/example/project";
    await page.addInitScript((url) => {
      localStorage.setItem("cognitiveTours.repoUrl", url);
    }, repoUrl);
    await page.goto("/");
    const header = page.getByTestId("app-header");
    const link = header.getByRole("link", {
      name: "Open repository on GitHub",
    });
    await expect(link).toHaveAttribute("href", repoUrl);
    await expect(link).toHaveAttribute("target", "_blank");
    for (const width of [1440, 1024, 390]) {
      await page.setViewportSize({ width, height: 900 });
      const bounds = await link.boundingBox();
      expect(bounds).not.toBeNull();
      if (!bounds) throw new Error("Repository link is not measurable.");
      expect(bounds.x).toBeGreaterThanOrEqual(0);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
      expect(
        await header.evaluate(
          (element) => element.scrollWidth <= element.clientWidth,
        ),
      ).toBe(true);
      await expect(page.getByRole("button", { name: "Intro" })).toBeVisible();
      await expect(
        page.getByRole("button", { name: "Claude Code skills" }),
      ).toBeVisible();
    }
  });
});

test.describe("responsive tour toolbar", () => {
  test("keeps navigation and filtering available on an empty map", async ({
    page,
  }) => {
    await page.route("**/api/data", (route) =>
      route.fulfill({ json: { waypoints: [], edges: [], tours: [] } }),
    );
    await page.setViewportSize({ width: 320, height: 900 });
    await page.goto("/");
    const toolbar = page.getByTestId("tour-toolbar");
    await expect(toolbar.getByLabel("Tour:")).toBeVisible();
    await expect(
      toolbar.getByRole("button", { name: "New tour" }),
    ).toBeVisible();
    const filter = toolbar.getByRole("button", { name: "Filter" });
    await filter.click();
    await expect(filter).toHaveAttribute("aria-expanded", "true");
    await expect(page.getByTestId("filter-panel")).toBeVisible();
    await expect(
      toolbar.getByRole("button", { name: "Arrange map" }),
    ).toHaveCount(0);
    await expect(toolbar.getByRole("button", { name: "Data" })).toBeVisible();
  });

  test("keeps navigation and data actions reachable in map and tour modes", async ({
    page,
  }) => {
    await page.route("**/api/data", (route) =>
      route.fulfill({
        json: {
          waypoints: [
            {
              id: "toolbar-waypoint",
              label: "Toolbar waypoint",
              type: "Feature",
              position: { x: 0, y: 0 },
            },
          ],
          edges: [],
          tours: [
            {
              id: "toolbar-tour",
              name: "A long tour name for testing toolbar resizing",
              description: "",
              stops: [{ waypointId: "toolbar-waypoint" }],
            },
          ],
        },
      }),
    );
    await page.goto("/");
    const toolbar = page.getByTestId("tour-toolbar");
    await expect(toolbar).toBeVisible();
    const selector = page.getByLabel("Tour:");
    const chevron = page.getByTestId("tour-selector-chevron");
    const filter = toolbar.getByRole("button", { name: /^Filter/ });
    const data = toolbar.getByRole("button", { name: "Data", exact: true });

    const expectInsideViewport = async (
      locator: import("@playwright/test").Locator,
    ) => {
      await expect(locator).toBeVisible();
      const bounds = await locator.boundingBox();
      const viewport = page.viewportSize();
      if (!bounds || !viewport) throw new Error("Element is not measurable.");
      expect(bounds.x).toBeGreaterThanOrEqual(0);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(viewport.width);
    };

    const expectMatchingControls = async (names: string[]) => {
      const style = (locator: import("@playwright/test").Locator) =>
        locator.evaluate((element) => {
          const computed = getComputedStyle(element);
          return {
            height: computed.height,
            fontSize: computed.fontSize,
            fontWeight: computed.fontWeight,
            borderRadius: computed.borderRadius,
          };
        });
      const selectorStyle = await style(selector);
      expect(selectorStyle.height).toBe("40px");
      for (const name of names) {
        expect(
          await style(toolbar.getByRole("button", { name, exact: true })),
        ).toEqual(selectorStyle);
      }
    };

    const expectToolbarOrder = async (expected: string[]) => {
      await expect
        .poll(async () =>
          toolbar
            .locator("select, button")
            .evaluateAll((els) =>
              els.map((el) =>
                el instanceof HTMLSelectElement
                  ? "Tour:"
                  : el.textContent?.trim(),
              ),
            ),
        )
        .toEqual(expected);
    };

    const expectReadableControl = async (
      locator: import("@playwright/test").Locator,
    ) => {
      const ratios = await locator.evaluate((element) => {
        const toolbar = element.closest('[data-testid="tour-toolbar"]');
        if (!toolbar) throw new Error("Toolbar not found.");
        const style = getComputedStyle(element);
        const canvas = document.createElement("canvas");
        const context = canvas.getContext("2d");
        if (!context) throw new Error("Cannot measure rendered colors.");
        const luminance = (color: string) => {
          context.clearRect(0, 0, 1, 1);
          context.fillStyle = color;
          context.fillRect(0, 0, 1, 1);
          const channels = [
            ...context.getImageData(0, 0, 1, 1).data.slice(0, 3),
          ].map((value) => {
            const c = value / 255;
            return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
          });
          return (
            0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2]
          );
        };
        const ratio = (a: string, b: string) => {
          const x = luminance(a);
          const y = luminance(b);
          return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
        };
        return {
          text: ratio(style.color, style.backgroundColor),
          border: ratio(
            style.borderColor,
            getComputedStyle(toolbar).backgroundColor,
          ),
        };
      });
      expect(ratios.text).toBeGreaterThanOrEqual(4.5);
      expect(ratios.border).toBeGreaterThanOrEqual(3);
    };

    for (const width of [320, 390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await expectToolbarOrder([
        "Tour:",
        "New tour",
        "Filter",
        "Arrange map",
        "Data",
      ]);
      await expectInsideViewport(selector);
      const selectorBounds = await selector.boundingBox();
      const chevronBounds = await chevron.boundingBox();
      const dataChevron = data.locator("svg");
      const dataChevronBounds = await dataChevron.boundingBox();
      if (!selectorBounds || !chevronBounds || !dataChevronBounds)
        throw new Error("Toolbar chevrons are not measurable.");
      await expect(dataChevron).toHaveAttribute("aria-hidden", "true");
      expect(dataChevronBounds.width).toBe(chevronBounds.width);
      expect(dataChevronBounds.height).toBe(chevronBounds.height);
      expect(
        selectorBounds.x +
          selectorBounds.width -
          (chevronBounds.x + chevronBounds.width),
      ).toBe(12);
      expect(
        await selector.evaluate((element) =>
          parseFloat(getComputedStyle(element).paddingRight),
        ),
      ).toBeGreaterThanOrEqual(40);
      await expectInsideViewport(filter);
      await expectInsideViewport(
        toolbar.getByRole("button", { name: "New tour" }),
      );
      await expectInsideViewport(
        toolbar.getByRole("button", { name: "Arrange map" }),
      );
      await expectInsideViewport(data);
      await expectMatchingControls([
        "Filter",
        "New tour",
        "Arrange map",
        "Data",
      ]);
      if (width === 1440) {
        for (const control of [selector, filter, data]) {
          await expectReadableControl(control);
        }
        await filter.hover();
        await expectReadableControl(filter);
      }
      await expect
        .poll(() => toolbar.evaluate((el) => el.scrollWidth <= el.clientWidth))
        .toBe(true);

      await data.focus();
      await page.keyboard.press("Enter");
      await expect(data).toHaveAttribute("aria-expanded", "true");
      await expectInsideViewport(
        page.getByRole("group", { name: "Data actions" }),
      );
      await expect(
        page.getByRole("button", { name: "Import backup (JSON)", exact: true }),
      ).toBeVisible();
      await expect(
        page.getByRole("button", {
          name: "Export full map as Markdown",
          exact: true,
        }),
      ).toBeVisible();
      await expect(
        page.getByRole("button", {
          name: "Download backup (JSON)",
          exact: true,
        }),
      ).toBeVisible();
      await expect(
        page.getByRole("group", { name: "Data actions" }).getByRole("button"),
      ).toHaveText([
        "Import backup (JSON)",
        "Download backup (JSON)",
        "Export full map as Markdown",
      ]);
      if (width === 1440) {
        const [download] = await Promise.all([
          page.waitForEvent("download"),
          page
            .getByRole("button", {
              name: "Export full map as Markdown",
              exact: true,
            })
            .click(),
        ]);
        expect(download.suggestedFilename()).toMatch(/full-map-.*\.md$/);
        await data.click();
      }
      await page.keyboard.press("Tab");
      await expect(
        page.getByRole("button", { name: "Import backup (JSON)", exact: true }),
      ).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(data).toBeFocused();
      await expect(data).toHaveAttribute("aria-expanded", "false");

      await filter.focus();
      await page.keyboard.press("Enter");
      await expect(filter).toHaveAttribute("aria-expanded", "true");
      await expectInsideViewport(page.getByTestId("filter-panel"));
      await expect(
        page.getByRole("button", { name: "Intent layer", exact: true }),
      ).toBeVisible();
      await expect(
        page.getByRole("button", { name: "Technical layer", exact: true }),
      ).toBeVisible();
      if (width === 320) {
        await page.getByRole("button", { name: "Select none" }).click();
        await expect(filter).toHaveText("Filter (10 hidden)");
        await expectInsideViewport(filter);
        await expectInsideViewport(selector);
        await page.getByRole("button", { name: "Select all" }).click();
      }
      await page.getByRole("heading", { name: "Cognitive Tours" }).click();
      await expect(filter).toHaveAttribute("aria-expanded", "false");
      await expect(page.getByText("New to you only (0)")).toHaveCount(0);
      await data.click();
      await page.getByRole("heading", { name: "Cognitive Tours" }).click();
      await expect(data).toHaveAttribute("aria-expanded", "false");

      await selector.selectOption("toolbar-tour");
      await expectToolbarOrder([
        "Tour:",
        "Filter",
        "Markdown view",
        "Edit tour",
        "Exit tour",
        "Data",
      ]);
      await expect(
        toolbar.getByRole("button", { name: "New tour" }),
      ).toHaveCount(0);
      await selector.focus();
      for (const name of [
        "Filter",
        "Markdown view",
        "Edit tour",
        "Exit tour",
        "Data",
      ]) {
        await page.keyboard.press("Tab");
        const button = toolbar.getByRole("button", { name, exact: true });
        await expect(button).toBeFocused();
        expect(
          await button.evaluate((element) =>
            parseFloat(getComputedStyle(element).outlineWidth),
          ),
        ).toBeGreaterThanOrEqual(2);
      }
      if (width === 1440) {
        for (const control of [
          selector,
          toolbar.getByRole("button", { name: "Markdown view" }),
          toolbar.getByRole("button", { name: "Exit tour" }),
        ]) {
          await expectReadableControl(control);
        }
      }
      for (const name of ["Edit tour", "Markdown view", "Exit tour", "Data"]) {
        await expectInsideViewport(
          toolbar.getByRole("button", { name, exact: true }),
        );
      }
      await expectMatchingControls([
        "Filter",
        "Edit tour",
        "Markdown view",
        "Exit tour",
        "Data",
      ]);
      await expect
        .poll(() => toolbar.evaluate((el) => el.scrollWidth <= el.clientWidth))
        .toBe(true);
      await data.click();
      await expectInsideViewport(
        page.getByRole("group", { name: "Data actions" }),
      );
      await expect(
        page.getByRole("button", {
          name: "Export tour as Markdown",
          exact: true,
        }),
      ).toBeVisible();
      await expect(
        page.getByRole("button", {
          name: "Download backup (JSON)",
          exact: true,
        }),
      ).toHaveCount(0);
      if (width === 1440) {
        const [download] = await Promise.all([
          page.waitForEvent("download"),
          page
            .getByRole("button", {
              name: "Export tour as Markdown",
              exact: true,
            })
            .click(),
        ]);
        expect(download.suggestedFilename()).toMatch(/\.md$/);
        await data.click();
      }
      await page.keyboard.press("Escape");
      await expect(selector).toHaveValue("toolbar-tour");
      await expect(data).toBeFocused();
      await filter.click();
      if (width !== 390) {
        await page.getByRole("button", { name: "Select none" }).click();
        await expect(filter).toHaveText("Filter (10 hidden)");
      }
      const filterLabel = width === 390 ? "Filter" : "Filter (10 hidden)";
      const viewButton = toolbar.getByRole("button", { name: "Markdown view" });
      const controls = [
        filter,
        viewButton,
        toolbar.getByRole("button", { name: "Edit tour" }),
        toolbar.getByRole("button", { name: "Exit tour" }),
        data,
      ];
      const before = await Promise.all(
        controls.map((control) => control.boundingBox()),
      );
      await viewButton.focus();
      await page.keyboard.press("Enter");
      await expectToolbarOrder([
        "Tour:",
        filterLabel,
        "Graph view",
        "Edit tour",
        "Exit tour",
        "Data",
      ]);
      const graphButton = toolbar.getByRole("button", { name: "Graph view" });
      const after = await Promise.all(
        [filter, graphButton, ...controls.slice(2)].map((control) =>
          control.boundingBox(),
        ),
      );
      expect(after).toEqual(before);
      await expect(filter).toHaveAttribute("aria-disabled", "true");
      await expect(filter).toHaveAccessibleDescription(
        "Filtering applies to the graph.",
      );
      await expect(page.getByTestId("filter-panel")).toHaveCount(0);
      await expect(
        page.getByTestId("tour-markdown").getByRole("heading", {
          name: /Toolbar waypoint/,
        }),
      ).toBeVisible();
      await selector.focus();
      await page.keyboard.press("Tab");
      await expect(filter).toBeFocused();
      await expect(page.getByRole("tooltip")).toBeVisible();
      await page.keyboard.press("Enter");
      await expect(page.getByTestId("filter-panel")).toHaveCount(0);
      await page.keyboard.press("Escape");
      await expect(page.locator("#filter-graph-only")).toBeHidden();
      await expect(selector).toHaveValue("toolbar-tour");
      await page.keyboard.press("Tab");
      await expect(graphButton).toBeFocused();
      await page.mouse.move(0, 0);
      await filter.hover();
      const tooltip = page.getByRole("tooltip");
      await expect(tooltip).toBeVisible();
      const filterBounds = await filter.boundingBox();
      const tooltipBounds = await tooltip.boundingBox();
      if (!filterBounds || !tooltipBounds)
        throw new Error("Filter tooltip is not measurable.");
      await page.mouse.move(filterBounds.x + 10, filterBounds.y + 10);
      await page.mouse.move(filterBounds.x + 10, tooltipBounds.y + 5);
      await expect(tooltip).toBeVisible();
      await tooltip.hover();
      await expect(tooltip).toBeVisible();
      await graphButton.focus();
      for (const control of [filter, graphButton, ...controls.slice(2)]) {
        await expectInsideViewport(control);
      }
      await data.click();
      await expect(
        page.getByRole("button", {
          name: "Export tour as Markdown",
          exact: true,
        }),
      ).toBeVisible();
      await data.click();
      await expectInsideViewport(
        toolbar.getByRole("button", { name: "Exit tour" }),
      );
      await graphButton.focus();
      await page.keyboard.press("Enter");
      await expect(filter).not.toHaveAttribute("aria-disabled", "true");
      await filter.click();
      const goal = page.getByLabel("Goal", { exact: true });
      if (width === 390) await expect(goal).toBeChecked();
      else await expect(goal).not.toBeChecked();
      await filter.click();
      await toolbar.getByRole("button", { name: "Exit tour" }).click();
      await expect(selector).toHaveValue("");
      await selector.focus();
      await page.keyboard.press("a");
      await expect(selector).toHaveValue("toolbar-tour");
      await selector.selectOption("");
    }
  });
});

test("waypoint controls remain reachable at different widths", async ({
  page,
}) => {
  await page.route("**/api/data", (route) =>
    route.fulfill({
      json: {
        waypoints: [
          {
            id: "narrow-controls",
            label: "Narrow controls waypoint",
            type: "Feature",
            position: { x: 0, y: 0 },
          },
        ],
        edges: [],
        tours: [],
      },
    }),
  );
  await page.goto("/");

  for (const width of [320, 390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const panel = page.getByTestId("about-this-waypoint");
    const add = panel.getByRole("button", { name: "Add waypoint" });
    const search = panel.getByRole("textbox", { name: "Search waypoints" });
    const collapse = panel.getByRole("button", {
      name: "Collapse waypoint panel",
    });
    await expect(add).toBeVisible();
    await expect(search).toBeVisible();
    const panelBounds = await panel.boundingBox();
    const searchBounds = await search.boundingBox();
    const mapBounds = await page.locator(".react-flow__pane").boundingBox();
    const collapseBounds = await collapse.boundingBox();
    if (!panelBounds || !searchBounds || !mapBounds || !collapseBounds)
      throw new Error("Waypoint controls are not measurable.");
    expect(collapseBounds.width).toBeGreaterThanOrEqual(40);
    expect(collapseBounds.height).toBeGreaterThanOrEqual(40);
    expect(collapseBounds.x + collapseBounds.width).toBeLessThanOrEqual(
      panelBounds.x + panelBounds.width,
    );
    expect(mapBounds.width).toBeGreaterThan(0);
    expect(searchBounds.width).toBeGreaterThanOrEqual(80);
    expect(searchBounds.x + searchBounds.width).toBeLessThanOrEqual(
      panelBounds.x + panelBounds.width,
    );
    await search.fill("not found");
    await expect(page.getByTestId("search-counter")).toHaveText(/No matches/);

    await collapse.focus();
    await expect(collapse).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("canvas-add-waypoint")).toBeVisible();
    await expect(
      page.getByRole("textbox", { name: "Search waypoints" }),
    ).toHaveValue("not found");
    const expand = page.getByRole("button", { name: "Expand waypoint panel" });
    await expect(expand.getByText("Waypoints")).toBeVisible();
    const expandBounds = await expand.boundingBox();
    if (!expandBounds) throw new Error("Expand control is not measurable.");
    expect(expandBounds.width).toBeGreaterThanOrEqual(40);
    expect(expandBounds.height).toBeGreaterThanOrEqual(40);
    if (width === 320) {
      await expand.focus();
      await expect(expand).toBeFocused();
      await page.keyboard.press("Enter");
    } else {
      await expand.click({
        position: { x: expandBounds.width / 2, y: expandBounds.height - 10 },
      });
    }
    await expect(page.getByTestId("panel-add-waypoint")).toBeVisible();
    await page.getByRole("textbox", { name: "Search waypoints" }).clear();
  }
});

test.describe("project name", () => {
  test("no notice and a black header when the site settings are unset", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(
      page.getByRole("heading", { name: "Cognitive Tours" }),
    ).toBeVisible();
    await expect(page.getByTestId("site-notice")).toHaveCount(0);
    await expect(page.getByTestId("app-header")).toHaveClass(/bg-black/);
  });

  test("site notice and colour settings are cleaned up or ignored", () => {
    expect(parseSiteNotice(undefined)).toBeNull();
    expect(parseSiteNotice("   ")).toBeNull();
    expect(parseSiteNotice("  Demo site:\n  edits may be lost. ")).toBe(
      "Demo site: edits may be lost.",
    );
    expect(parseSiteNotice("x".repeat(400))).toHaveLength(300);

    expect(parseSiteColor("#7f1d1d")).toBe("#7f1d1d");
    expect(parseSiteColor(" #abc ")).toBe("#abc");
    for (const bad of [
      undefined,
      "",
      "red",
      "7f1d1d",
      "#12345",
      "url(x)",
      "#7f1d1d; color: red",
    ]) {
      expect(parseSiteColor(bad), String(bad)).toBeNull();
    }
    // NEXT_PUBLIC_CANVAS_COLOR goes through the same parser (CANVAS_COLOR).
    expect(parseSiteColor("#fce7f3")).toBe("#fce7f3");
  });

  test("no repository link when no GitHub repository is configured", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(
      page.getByRole("heading", { name: "Cognitive Tours" }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Open repository on GitHub" }),
    ).toHaveCount(0);
    await expect(page).toHaveTitle("Cognitive Tours");
  });

  test("exports carry the project name only when one is given", () => {
    const wp: Waypoint = {
      id: "w1",
      label: "A waypoint",
      type: "Feature",
      position: { x: 0, y: 0 },
    };
    const tour: Tour = {
      id: "t1",
      name: "A tour",
      description: "",
      stops: [{ waypointId: "w1" }],
    };

    expect(generateTourMarkdown(tour, [wp], { projectName: "Acme" })).toContain(
      "*Project: Acme*",
    );
    expect(generateTourMarkdown(tour, [wp])).not.toContain("Project:");

    expect(generateFullMapMarkdown([wp], { projectName: "Acme" })).toMatch(
      /^# Full Map: Acme$/m,
    );
    expect(generateFullMapMarkdown([wp])).toMatch(/^# Full Map$/m);
  });
});

test.describe("code folder setting", () => {
  const label = "Code Folder Waypoint";

  test.afterEach(async ({ request }) => {
    const { waypoints } = await (await request.get("/api/data")).json();
    const wp = waypoints.find((w: { label: string }) => w.label === label);
    if (wp) await request.delete(`/api/waypoints/${wp.id}`);
  });

  test("Open in VS Code uses the folder set in this browser, and remembers it", async ({
    page,
  }) => {
    await page.goto("/");
    await page.getByTestId("panel-add-waypoint").click();
    const form = page.locator(".fixed.inset-0.z-50");
    await form.getByPlaceholder("Short descriptive title").fill(label);
    await form.locator("select").selectOption("Code Component");
    await form.getByPlaceholder(/MyComponent\.tsx/).fill("app/page.tsx");
    await form.getByRole("button", { name: "Save" }).click();
    await page.locator(".react-flow__node").getByText(label).click();

    // No folder yet: no broken link, just the prompt to set one.
    await expect(
      page.getByRole("link", { name: "Open in VS Code" }),
    ).toHaveCount(0);
    await page
      .getByRole("button", { name: "Set your code folder to open in VS Code" })
      .click();
    await page.getByLabel("Your code folder").fill("/tmp/repo/");
    await page.getByRole("button", { name: "Save" }).click();

    const link = page.getByRole("link", { name: "Open in VS Code" });
    await expect(link).toHaveAttribute(
      "href",
      "vscode://file/tmp/repo/app/page.tsx",
    );

    await page.reload();
    await page.locator(".react-flow__node").getByText(label).click();
    await expect(
      page.getByRole("link", { name: "Open in VS Code" }),
    ).toHaveAttribute("href", "vscode://file/tmp/repo/app/page.tsx");
  });
});

test.describe("GitHub repo links", () => {
  const label = "Repo Link Waypoint";
  const acme = "https://github.com/acme-startup/acme";

  test.afterEach(async ({ request }) => {
    const { waypoints } = await (await request.get("/api/data")).json();
    const wp = waypoints.find((w: { label: string }) => w.label === label);
    if (wp) await request.delete(`/api/waypoints/${wp.id}`);
  });

  test("normalizes the repo addresses people paste", () => {
    for (const input of [
      acme,
      `${acme}/`,
      `${acme}.git`,
      `${acme}/tree/main/app`,
      "github.com/acme-startup/acme",
      "git@github.com:acme-startup/acme.git",
    ]) {
      expect(normalizeGitHubRepo(input), input).toBe(acme);
    }
    for (const bad of [
      "https://gitlab.com/x/y",
      "acme",
      "https://github.com/acme-startup",
      "",
    ]) {
      expect(normalizeGitHubRepo(bad), bad).toBeNull();
    }
  });

  test("exports link file paths to GitHub only when a repo is known", () => {
    const wp: Waypoint = {
      id: "w1",
      label: "A",
      type: "Code Component",
      filePath: "app/page.tsx",
      position: { x: 0, y: 0 },
    };
    expect(generateFullMapMarkdown([wp], { repoUrl: acme })).toContain(
      `[\`app/page.tsx\`](${acme}/blob/HEAD/app/page.tsx)`,
    );
    expect(generateFullMapMarkdown([wp])).toContain("`app/page.tsx`");
    expect(generateFullMapMarkdown([wp])).not.toContain("github.com");
  });

  test("a student sets the repo once and gets View on GitHub", async ({
    page,
  }) => {
    await page.goto("/");
    const headerLink = page.getByRole("link", {
      name: "Open repository on GitHub",
    });
    await expect(headerLink).toHaveCount(0);
    await page.getByTestId("panel-add-waypoint").click();
    const form = page.locator(".fixed.inset-0.z-50");
    await form.getByPlaceholder("Short descriptive title").fill(label);
    await form.locator("select").selectOption("Code Component");
    await form.getByPlaceholder(/MyComponent\.tsx/).fill("app/page.tsx");
    await form.getByRole("button", { name: "Save" }).click();
    await page.locator(".react-flow__node").getByText(label).click();

    await expect(
      page.getByRole("link", { name: "View on GitHub" }),
    ).toHaveCount(0);
    await page
      .getByRole("button", { name: "Set your team's GitHub repo" })
      .click();
    const input = page.getByLabel("Your team's GitHub repo");

    await input.fill("acme");
    await page.getByRole("button", { name: "Save" }).click();
    await expect(
      page.getByText("That doesn't look like a GitHub repo link."),
    ).toBeVisible();

    await input.fill(`${acme}.git`);
    await page.getByRole("button", { name: "Save" }).click();
    await expect(headerLink).toHaveAttribute("href", acme);
    const link = page.getByRole("link", { name: "View on GitHub" });
    await expect(link).toHaveAttribute(
      "href",
      `${acme}/blob/HEAD/app/page.tsx`,
    );

    await page.reload();
    await expect(headerLink).toHaveAttribute("href", acme);
    await page.locator(".react-flow__node").getByText(label).click();
    await expect(
      page.getByRole("link", { name: "View on GitHub" }),
    ).toHaveAttribute("href", `${acme}/blob/HEAD/app/page.tsx`);

    // Removing the personal setting falls back to the site's (none in tests).
    await page.getByRole("button", { name: "change repo" }).click();
    await page.getByRole("button", { name: "Remove my repo setting" }).click();
    await expect(headerLink).toHaveCount(0);
    await expect(
      page.getByRole("link", { name: "View on GitHub" }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Set your team's GitHub repo" }),
    ).toBeVisible();
  });

  test("tour markdown keeps the GitHub link name with a decorative icon", async ({
    page,
    request,
  }) => {
    const waypointId = `w-markdown-link-${Date.now()}`;
    const tourId = `t-markdown-link-${Date.now()}`;
    const tourName = `Markdown Link ${tourId}`;
    const repoUrl = "https://github.com/acme-startup/acme";
    const waypointResponse = await request.post("/api/waypoints", {
      data: {
        id: waypointId,
        label: "Markdown linked waypoint",
        type: "Code Component",
        filePath: "app/page.tsx",
        position: { x: 0, y: 0 },
      },
    });
    expect(waypointResponse.ok()).toBeTruthy();

    try {
      const tourResponse = await request.post("/api/tours", {
        data: {
          id: tourId,
          name: tourName,
          description: "",
          stops: [{ waypointId }],
        },
      });
      expect(tourResponse.ok()).toBeTruthy();

      await page.addInitScript((url) => {
        localStorage.setItem("cognitiveTours.repoUrl", url);
      }, repoUrl);
      await page.goto("/");
      await page.getByLabel("Tour:").selectOption({ label: tourName });
      await page.getByRole("button", { name: "Markdown view" }).click();

      const link = page
        .getByTestId("tour-markdown")
        .getByRole("link", { name: "View on GitHub" });
      await expect(link).toHaveAttribute(
        "href",
        `${repoUrl}/blob/HEAD/app/page.tsx`,
      );
      await expect(link).toHaveAccessibleName("View on GitHub");
      await expect(link.locator('svg[aria-hidden="true"]')).toBeVisible();
    } finally {
      await request.delete(`/api/tours/${tourId}`);
      await request.delete(`/api/waypoints/${waypointId}`);
    }
  });
});

test.describe("full links as file paths", () => {
  const notes =
    "https://github.com/acme-startup/customer-notes/blob/main/acme.md";
  const doc = "https://docs.example.com/interviews/acme";
  const labels = ["GitHub Link Waypoint", "Doc Link Waypoint"];

  test.afterEach(async ({ request }) => {
    const { waypoints } = await (await request.get("/api/data")).json();
    for (const wp of waypoints.filter((w: { label: string }) =>
      labels.includes(w.label),
    )) {
      await request.delete(`/api/waypoints/${wp.id}`);
    }
  });

  test("link paths are used as-is, everywhere", () => {
    expect(isLinkPath(notes)).toBe(true);
    expect(isLinkPath("src/app.tsx")).toBe(false);
    expect(githubFileLink(null, notes)).toBe(notes);
    expect(githubFileLink("https://github.com/acme-startup/acme", notes)).toBe(
      notes,
    );
    expect(vscodeLink("/Users/you/repo", notes)).toBeNull();
    expect(linkLabel(notes)).toBe("View on GitHub");
    expect(linkLabel(doc)).toBe("Open link");
    const wp: Waypoint = {
      id: "w1",
      label: "A",
      type: "User Need",
      filePath: notes,
      position: { x: 0, y: 0 },
    };
    expect(generateFullMapMarkdown([wp])).toContain(`[\`${notes}\`](${notes})`);
  });

  test("a waypoint linked to another repo or a doc needs no setup", async ({
    page,
  }) => {
    await page.goto("/");
    for (const [label, link] of [
      [labels[0], notes],
      [labels[1], doc],
    ]) {
      await page.getByTestId("panel-add-waypoint").click();
      const form = page.locator(".fixed.inset-0.z-50");
      await form.getByPlaceholder("Short descriptive title").fill(label);
      await form.locator("select").selectOption("User Need");
      await form.getByPlaceholder(/MyComponent\.tsx/).fill(link);
      await form.getByRole("button", { name: "Save" }).click();
    }

    await page.locator(".react-flow__node").getByText(labels[0]).click();
    await expect(
      page.getByRole("link", { name: "View on GitHub" }),
    ).toHaveAttribute("href", notes);
    await expect(
      page.getByRole("button", { name: "Set your team's GitHub repo" }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", {
        name: "Set your code folder to open in VS Code",
      }),
    ).toHaveCount(0);

    await page.locator(".react-flow__node").getByText(labels[1]).click();
    await expect(page.getByRole("link", { name: "Open link" })).toHaveAttribute(
      "href",
      doc,
    );
  });
});

test.describe("download backup", () => {
  test("downloads this site's map as restorable JSON", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "Data", exact: true }).click();
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page
        .getByRole("button", { name: "Download backup (JSON)", exact: true })
        .click(),
    ]);
    expect(download.suggestedFilename()).toMatch(
      /backup-\d{4}-\d{2}-\d{2}-\d{6}-\d{3}Z\.json$/,
    );
    const backup = JSON.parse(fs.readFileSync(await download.path(), "utf8"));
    expect(Array.isArray(backup.waypoints)).toBe(true);
    expect(Array.isArray(backup.edges)).toBe(true);
    expect(Array.isArray(backup.tours)).toBe(true);
  });
});

test.describe("markdown view navigation", () => {
  const tourName = "Markdown Jump Tour";

  test.afterEach(async ({ request }) => {
    const { tours } = await (await request.get("/api/data")).json();
    const tour = tours.find((t: { name: string }) => t.name === tourName);
    if (tour) await request.delete(`/api/tours/${tour.id}`);
  });

  test("opens at the top and jumps to the current stop on request", async ({
    page,
    request,
  }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "New tour" }).click();
    const modal = page.locator(".fixed.inset-0.z-50");
    await modal.getByPlaceholder("Tour name").fill(tourName);
    const picker = modal
      .locator("select")
      .filter({ hasText: "Add a waypoint" });
    // Enough stops that the last one starts well below the fold.
    for (let i = 1; i <= 10; i++) await picker.selectOption({ index: i });
    await modal.getByRole("button", { name: "Save" }).click();

    await page.getByLabel("Tour:").selectOption({ label: tourName });
    for (let i = 0; i < 9; i++)
      await page.getByRole("button", { name: "Next", exact: true }).click();
    const { tours } = await (await request.get("/api/data")).json();
    const tour = tours.find((t: { name: string }) => t.name === tourName);
    expect(tour).toBeTruthy();
    await page.getByRole("button", { name: "Show whole tour" }).click();
    await page.getByTestId(`rf__node-${tour.stops[0].waypointId}`).click();
    const resume = page.getByRole("button", { name: "Resume tour" });
    await expect(resume).toBeVisible();
    await expect(resume.locator('svg[aria-hidden="true"]')).toBeVisible();
    await page.getByRole("button", { name: "Markdown view" }).click();

    const markdown = page.getByTestId("tour-markdown");
    const jump = markdown.getByRole("button", { name: "Jump to current stop" });
    await expect(
      markdown.getByRole("heading", { name: tourName }),
    ).toBeInViewport();
    expect(await markdown.evaluate((element) => element.scrollTop)).toBe(0);
    await expect(page.locator("#stop-9").locator("..")).toHaveClass(
      /active-stop/,
    );
    await jump.focus();
    await page.keyboard.press("Enter");
    await expect(page.locator("#stop-9")).toBeFocused();
    await expect(page.locator("#stop-9")).toBeInViewport();
    await expect(page.locator("#stop-0")).not.toBeInViewport();

    await page.getByRole("button", { name: "Graph view" }).click();
    await page.getByRole("button", { name: "Markdown view" }).click();
    await expect(
      markdown.getByRole("heading", { name: tourName }),
    ).toBeInViewport();
    expect(await markdown.evaluate((element) => element.scrollTop)).toBe(0);
    await jump.click();
    await expect(page.locator("#stop-9")).toBeFocused();
    await page
      .getByLabel("Tour:")
      .selectOption({ label: "New Developer Orientation" });
    await expect(
      markdown.getByRole("heading", { name: "New Developer Orientation" }),
    ).toBeInViewport();
    expect(await markdown.evaluate((element) => element.scrollTop)).toBe(0);
    await expect(page.locator("#stop-0").locator("..")).toHaveClass(
      /active-stop/,
    );
  });

  test("hides the jump when a tour has no valid current stop", async ({
    page,
  }) => {
    await page.route("**/api/data", (route) =>
      route.fulfill({
        json: {
          waypoints: [],
          edges: [],
          tours: [
            {
              id: "empty-tour",
              name: "Empty tour",
              description: "",
              stops: [],
            },
            {
              id: "missing-stop",
              name: "Missing stop",
              description: "",
              stops: [{ waypointId: "missing" }],
            },
          ],
        },
      }),
    );
    await page.goto("/");
    await page.getByLabel("Tour:").selectOption("empty-tour");
    await page.getByRole("button", { name: "Markdown view" }).click();
    const markdown = page.getByTestId("tour-markdown");
    await expect(
      markdown.getByText("This tour has no waypoints yet."),
    ).toBeVisible();
    await expect(
      markdown.getByRole("button", { name: "Jump to current stop" }),
    ).toHaveCount(0);
    await page.getByLabel("Tour:").selectOption("missing-stop");
    await expect(
      markdown.getByRole("heading", { name: "Missing stop" }),
    ).toBeVisible();
    await expect(
      markdown.getByRole("button", { name: "Jump to current stop" }),
    ).toHaveCount(0);
  });
});

test.describe("search highlights instead of hiding", () => {
  const word = `Zebrafish${Date.now()}`;
  const labels = [`${word} Alpha`, `${word} Beta`, `Unrelated ${Date.now()}`];

  test.afterEach(async ({ request }) => {
    for (const [i] of labels.entries())
      await request.delete(`/api/waypoints/w-search-${i}`);
  });

  test("matches are spotlighted one at a time and nothing is hidden", async ({
    page,
    request,
  }) => {
    for (const [i, label] of labels.entries()) {
      await request.post("/api/waypoints", {
        data: {
          id: `w-search-${i}`,
          label,
          type: "Feature",
          position: { x: 2000 + i * 250, y: 2000 },
        },
      });
    }
    await page.goto("/");
    const nodes = page.locator(".react-flow__node");
    await expect(nodes.filter({ hasText: labels[2] })).toHaveCount(1);
    const before = await nodes.count();

    const search = page.getByPlaceholder("Search…");
    await expect(
      page.getByTestId("about-this-waypoint").getByPlaceholder("Search…"),
    ).toBeVisible();
    await search.pressSequentially(word);
    await expect(search).toBeFocused();
    await expect(nodes).toHaveCount(before);
    await expect(page.getByTestId("search-counter")).toHaveText(/1 of 2/);
    await page.setViewportSize({ width: 594, height: 292 });
    const searchCounter = page.getByTestId("search-counter");
    for (const name of ["Previous match", "Next match", "Exit search"]) {
      await expect(
        searchCounter.getByRole("button", { name }).locator("svg"),
      ).toBeVisible();
    }
    await expect(page.locator("[data-current-match]")).toHaveText(
      new RegExp(labels[0]),
    );
    await expect(page.locator(".react-flow__node.selected")).toHaveText(
      new RegExp(labels[0]),
    );

    await search.press("Enter");
    await expect(page.getByTestId("search-counter")).toHaveText(/2 of 2/);
    await expect(page.locator("[data-current-match]")).toHaveText(
      new RegExp(labels[1]),
    );
    await expect(page.locator(".react-flow__node.selected")).toHaveText(
      new RegExp(labels[1]),
    );

    await search.press("Shift+Enter");
    await expect(page.getByTestId("search-counter")).toHaveText(/1 of 2/);

    await search.press("Escape");
    await expect(search).toHaveValue("");
    await expect(page.getByTestId("search-counter")).toHaveCount(0);
    await expect(page.locator("[data-current-match]")).toHaveCount(0);
    await expect(nodes.filter({ hasText: labels[2] })).not.toHaveAttribute(
      "style",
      /opacity/,
    );

    // Searching from the collapsed panel opens it on the match without
    // interrupting typing or losing the search.
    await page.getByTitle("Collapse waypoint panel").click();
    await expect(page.getByTestId("canvas-add-waypoint")).toBeVisible();
    await page.getByPlaceholder("Search…").pressSequentially(word);
    await expect(
      page.getByTestId("about-this-waypoint").getByPlaceholder("Search…"),
    ).toBeFocused();
    await expect(page.getByPlaceholder("Search…")).toHaveValue(word);
    await expect(page.getByTestId("search-counter")).toHaveText(/1 of 2/);

    // Clicking empty canvas ends the search too.
    await search.fill(word);
    await expect(page.locator("[data-current-match]")).toHaveCount(1);
    await clickEmptyCanvas(page);
    await expect(search).toHaveValue("");
    await expect(page.getByTestId("search-counter")).toHaveCount(0);
    await expect(page.locator("[data-current-match]")).toHaveCount(0);

    // So does clicking a waypoint, which stays selected.
    await search.fill(word);
    await expect(page.locator("[data-current-match]")).toHaveCount(1);
    await nodes.filter({ hasText: labels[1] }).click();
    await expect(search).toHaveValue("");
    await expect(page.locator("[data-current-match]")).toHaveCount(0);
    await expect(page.locator(".react-flow__node.selected")).toHaveText(
      new RegExp(labels[1]),
    );

    // So does the Exit search button.
    await search.fill(word);
    await expect(page.locator("[data-current-match]")).toHaveCount(1);
    await page.getByRole("button", { name: "Exit search" }).click();
    await expect(search).toHaveValue("");
    await expect(page.getByTestId("search-counter")).toHaveCount(0);
    await expect(page.locator("[data-current-match]")).toHaveCount(0);
  });
});

test.describe("site list comes from SITE_NAMES", () => {
  const saved = process.env.SITE_NAMES;
  test.afterEach(() => {
    if (saved === undefined) delete process.env.SITE_NAMES;
    else process.env.SITE_NAMES = saved;
  });

  test("own site first, then the names, without duplicates", () => {
    process.env.SITE_NAMES = " test, acme ,demo,acme,";
    expect(getSites()).toEqual([null, "test", "acme", "demo"]);
  });

  test("fails loudly when unset or invalid", () => {
    delete process.env.SITE_NAMES;
    expect(() => getSites()).toThrow(/SITE_NAMES is not set/);
    process.env.SITE_NAMES = "test,Bad Name";
    expect(() => getSites()).toThrow(/invalid names: Bad Name/);
  });
});

test.describe("nightly demo reset", () => {
  test("runs only on a demo site that opted in", () => {
    const demo = "Cognitive Tours (demo)";
    expect(resetPlan({})).toEqual({ skip: "RESET_NIGHTLY_FROM is not set" });
    expect(resetPlan({ RESET_NIGHTLY_FROM: "demo-canonical" })).toHaveProperty(
      "skip",
    );
    expect(
      resetPlan({
        RESET_NIGHTLY_FROM: "demo-canonical",
        NEXT_PUBLIC_PROJECT_NAME: "Acme",
      }),
    ).toHaveProperty("skip");
    expect(
      resetPlan({
        RESET_NIGHTLY_FROM: "demo-canonical",
        NEXT_PUBLIC_PROJECT_NAME: "Demolition crew",
      }),
    ).toHaveProperty("skip");
    expect(
      resetPlan({
        RESET_NIGHTLY_FROM: "backups/x.json",
        NEXT_PUBLIC_PROJECT_NAME: demo,
      }),
    ).toHaveProperty("skip");

    const canonical = resetPlan({
      RESET_NIGHTLY_FROM: "demo-canonical",
      NEXT_PUBLIC_PROJECT_NAME: demo,
    });
    expect(canonical).toMatchObject({ source: "demo-canonical" });
    expect(
      "data" in canonical && canonical.data.waypoints.length,
    ).toBeGreaterThan(0);
    expect(
      resetPlan({
        RESET_NIGHTLY_FROM: "demo-flask",
        NEXT_PUBLIC_PROJECT_NAME: "Flask (demo)",
      }),
    ).toMatchObject({ source: "demo-flask" });
    const empty = resetPlan({
      RESET_NIGHTLY_FROM: "empty",
      NEXT_PUBLIC_PROJECT_NAME: "Demo 3",
    });
    expect("data" in empty && empty.data).toEqual({
      waypoints: [],
      edges: [],
      tours: [],
    });
  });

  test("the route does nothing on a site that did not opt in", async ({
    request,
  }) => {
    const before = await (await request.get("/api/data")).json();
    const res = await request.get("/api/reset-nightly");
    expect(res.status()).toBe(204);
    const after = await (await request.get("/api/data")).json();
    expect(after.waypoints.length).toBe(before.waypoints.length);
  });
});

test.describe("edit passcode", () => {
  const saved = process.env.EDIT_PASSCODE;
  test.afterEach(() => {
    if (saved === undefined) delete process.env.EDIT_PASSCODE;
    else process.env.EDIT_PASSCODE = saved;
  });

  test("without a passcode set, every edit is allowed", () => {
    expect(editAllowed(undefined, null)).toBe(true);
    expect(editAllowed("  ", null)).toBe(true);
    delete process.env.EDIT_PASSCODE;
    expect(
      requireEditPasscode(
        new Request("http://x/api/waypoints", { method: "POST" }),
      ),
    ).toBeNull();
  });

  test("with one set, only the right passcode is allowed", async () => {
    expect(editAllowed("owl-river", null)).toBe(false);
    expect(editAllowed("owl-river", "owl-rive")).toBe(false);
    expect(editAllowed("owl-river", "Owl-River")).toBe(false);
    expect(editAllowed("owl-river", " owl-river ")).toBe(true);

    process.env.EDIT_PASSCODE = "owl-river";
    const refused = requireEditPasscode(
      new Request("http://x/api/waypoints", { method: "POST" }),
    );
    expect(refused?.status).toBe(401);
    expect(await refused?.json()).toEqual({
      error: "This map needs a passcode to edit",
    });
    const allowed = requireEditPasscode(
      new Request("http://x/api/waypoints", {
        method: "POST",
        headers: { [EDIT_PASSCODE_HEADER]: "owl-river" },
      }),
    );
    expect(allowed).toBeNull();
  });
});

test.describe("Start here tour setting", () => {
  const tours = [
    { id: "t-arch", name: "Architecture" },
    { id: "t-story", name: "A Research Story Behind Cognitive Tours" },
  ];
  test("opens the named tour, else the first, else none", () => {
    expect(
      pickStartHereTourId(tours, "A Research Story Behind Cognitive Tours"),
    ).toBe("t-story");
    expect(pickStartHereTourId(tours, "Renamed or deleted")).toBe("t-arch");
    expect(pickStartHereTourId(tours, null)).toBe("t-arch");
    expect(
      pickStartHereTourId([], "A Research Story Behind Cognitive Tours"),
    ).toBeNull();
  });
});

test.describe("empty map points to /first-tours", () => {
  test("shows the card with this site in the command, and copies it", async ({
    page,
    context,
    baseURL,
  }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.route("**/api/data", (route) =>
      route.fulfill({ json: { waypoints: [], edges: [], tours: [] } }),
    );
    await page.goto("/");
    const card = page.getByRole("region", {
      name: "Don't start from a blank page",
    });
    await expect(card).toBeVisible();
    // The build once dropped the space after <code>first-tours</code>.
    await expect(card).toContainText("first-tours skill");
    await expect(
      page.getByRole("button", { name: "Add first waypoint" }),
    ).toBeVisible();
    const origin = new URL(baseURL!).origin;
    await expect(card.getByTestId("first-tours-command")).toHaveText(
      `/cognitive-tours:first-tours site ${origin}`,
    );
    await card.getByRole("button", { name: "Copy command" }).click();
    await expect(card.getByRole("button", { name: "Copied" })).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      `/cognitive-tours:first-tours site ${origin}`,
    );
    await expect(
      card.getByRole("link", { name: "Cognitive Tours plugin" }),
    ).toHaveAttribute(
      "href",
      /github\.com\/margaretstorey\/cognitive-tours#skills-for-claude-code$/,
    );
  });

  test("is not shown when the map has waypoints", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator(".react-flow__node").first()).toBeVisible();
    await expect(
      page.getByRole("region", { name: "Don't start from a blank page" }),
    ).toHaveCount(0);
  });
});

test.describe("Claude Code skills panel", () => {
  const SKILLS = [
    "first-tours",
    "suggest-waypoint",
    "suggest-tour",
    "audit-waypoints",
    "audit-tours",
    "audit-intent",
  ];

  for (const width of [375, 1280]) {
    test(`wraps skills panel prose at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.goto("/");
      await page.getByRole("button", { name: "Claude Code skills" }).click();
      const dialog = page.getByRole("dialog", {
        name: "Claude Code skills for this map",
      });
      for (const paragraph of await dialog.locator("p, h3").all()) {
        expect(
          await paragraph.evaluate((el) => el.scrollWidth <= el.clientWidth),
        ).toBe(true);
      }
    });
  }

  test("closes with an accessible icon button", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "Claude Code skills" }).click();
    const dialog = page.getByRole("dialog", {
      name: "Claude Code skills for this map",
    });
    const close = dialog.getByRole("button", { name: "Close" });
    await expect(close).toHaveAccessibleName("Close");
    await expect(close.locator('svg[aria-hidden="true"]')).toBeVisible();
    await close.click();
    await expect(dialog).toHaveCount(0);
  });

  test("lists every skill with this site filled in, copies a command, and closes on Escape", async ({
    page,
    context,
    baseURL,
  }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.goto("/");
    await page.getByRole("button", { name: "Claude Code skills" }).click();
    const dialog = page.getByRole("dialog", {
      name: "Claude Code skills for this map",
    });
    await expect(dialog).toBeVisible();

    await expect(dialog.getByTestId("install-command")).toHaveText(
      "claude plugin install cognitive-tours --marketplace margaretstorey/cognitive-tours",
    );
    const origin = new URL(baseURL!).origin;
    for (const skill of SKILLS) {
      const command = dialog.getByTestId(`command-${skill}`);
      await expect(command).toHaveText(
        `/cognitive-tours:${skill} site ${origin}`,
      );
      // The whole command is visible (wrapped), not cut off.
      expect(
        await command.evaluate((el) => el.scrollWidth <= el.clientWidth),
      ).toBe(true);
    }
    await expect(dialog.getByTestId("first-time-note")).toContainText(
      "The first time, copy a full command",
    );
    await expect(dialog.getByTestId("first-time-note")).toContainText(
      "Or just ask Claude Code in your own words",
    );
    // How to get there: Claude Code, an update line, and (no repo set on the
    // test site) cd into your copy, then `claude`. No reset note off the demo.
    await expect(dialog.getByTestId("skills-intro")).toContainText(
      "The suggest skills add the waypoints",
    );
    await expect(dialog.getByTestId("update-command")).toHaveText(
      "claude plugin update cognitive-tours",
    );
    await expect(dialog.getByTestId("start-steps")).toContainText(
      "then type claude",
    );
    await expect(dialog.getByTestId("reset-note")).toHaveCount(0);
    // This map has waypoints, so first-tours says it's meant for an empty one.
    await expect(dialog.getByTestId("skill-first-tours")).toContainText(
      "Meant for an empty map",
    );

    const row = dialog.getByTestId("skill-suggest-waypoint");
    await row.getByRole("button", { name: "Copy" }).click();
    await expect(row.getByRole("button", { name: "Copied" })).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      `/cognitive-tours:suggest-waypoint site ${origin}`,
    );

    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  });

  test("a site that knows its repo offers a clone-and-start command", () => {
    expect(
      startInRepoCommand("https://github.com/margaretstorey/cognitive-tours"),
    ).toBe(
      "git clone https://github.com/margaretstorey/cognitive-tours && cd cognitive-tours && claude",
    );
    expect(startInRepoCommand("https://github.com/acme-startup/acme/")).toBe(
      "git clone https://github.com/acme-startup/acme/ && cd acme && claude",
    );
    expect(startInRepoCommand(null)).toBeNull();
  });

  test("Escape closes the panel without leaving an active tour", async ({
    page,
  }) => {
    await page.goto("/");
    await page
      .getByLabel("Tour:")
      .selectOption({ label: "New Developer Orientation" });
    await expect(page.getByText(/Stop 1 of/)).toBeVisible();

    await page.getByRole("button", { name: "Claude Code skills" }).click();
    await page.keyboard.press("Escape");
    await expect(
      page.getByRole("dialog", { name: "Claude Code skills for this map" }),
    ).toHaveCount(0);
    await expect(page.getByText(/Stop 1 of/)).toBeVisible();
  });
});

test.describe("zooming out on a large map", () => {
  const made: string[] = [];
  test.afterEach(async ({ request }) => {
    for (const id of made) await request.delete(`/api/waypoints/${id}`);
    made.length = 0;
  });

  test("the fit view control shows waypoints 6,000 units apart (below React Flow's default 0.5 zoom)", async ({
    page,
    request,
  }) => {
    const rand = () => Math.random().toString(36).slice(2, 8);
    const labels = [`Zoom Far West ${rand()}`, `Zoom Far East ${rand()}`];
    const spots = [
      { x: -3000, y: -2000 },
      { x: 3000, y: 2000 },
    ];
    for (let i = 0; i < 2; i++) {
      const id = `w-${Date.now()}-${rand()}`;
      const res = await request.post("/api/waypoints", {
        data: {
          id,
          label: labels[i],
          type: "Feature",
          description: "Far away.",
          notes: null,
          filePath: null,
          position: spots[i],
        },
      });
      expect(res.ok()).toBeTruthy();
      made.push(id);
    }

    await page.goto("/");
    // In dev mode the Next.js indicator ("N", bottom left) sits over this
    // control, so send the click to it directly.
    await page.locator(".react-flow__controls-fitview").dispatchEvent("click");
    const pane = (await page.locator(".react-flow__pane").boundingBox())!;
    for (const label of labels) {
      const node = page.locator(".react-flow__node", { hasText: label });
      await expect
        .poll(
          async () => {
            const b = await node.boundingBox();
            return (
              !!b &&
              b.x >= pane.x &&
              b.y >= pane.y &&
              b.x + b.width <= pane.x + pane.width &&
              b.y + b.height <= pane.y + pane.height
            );
          },
          { timeout: 5000 },
        )
        .toBe(true);
    }
  });
});
