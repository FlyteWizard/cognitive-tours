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

const tourName = "Bubble Test Tour";

test.afterEach(async ({ request }) => {
  const { tours, waypoints } = await (await request.get("/api/data")).json();
  for (const t of tours.filter((t: { name: string }) => t.name === tourName)) {
    await request.delete(`/api/tours/${t.id}`);
  }
  for (const w of waypoints as { id: string }[]) {
    if (w.id.startsWith("w-bubble-")) {
      expect(
        (await request.delete(`/api/waypoints/${w.id}`)).ok(),
      ).toBeTruthy();
    }
  }
});

/** A three-stop tour: words on stop 1, none on stop 2, closing words on stop 3. */
async function makeTour(
  request: APIRequestContext,
  nextLabel?: string,
  narrative = "Words for the first stop.",
) {
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const waypoints = [
    { x: -3000, y: -3000 },
    { x: -3000, y: -2760 },
    { x: -2760, y: -2760 },
    { x: -2760, y: -3000 },
  ].map((position, index) => ({
    id: `w-bubble-${suffix}-${index}`,
    label:
      index === 1 && nextLabel
        ? nextLabel
        : `Bubble waypoint ${suffix}-${index}`,
    type: "Feature",
    description: "A waypoint for the tour bubble tests.",
    position,
  }));
  for (const waypoint of waypoints) {
    const res = await request.post("/api/waypoints", { data: waypoint });
    expect(res.ok()).toBeTruthy();
  }
  const [a, b, c] = waypoints;
  const res = await request.post("/api/tours", {
    data: {
      id: `t-bubble-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      name: tourName,
      description: "",
      stops: [
        { waypointId: a.id, narrative },
        { waypointId: b.id },
        { waypointId: c.id, narrative: "Closing words." },
      ],
    },
  });
  expect(res.ok()).toBeTruthy();
  return waypoints;
}

test("the current stop speaks in a bubble on the map, with Prev and Next on it", async ({
  page,
  request,
}) => {
  const [a, b, c] = await makeTour(request);
  await page.goto("/");
  await page.getByLabel("Tour:").selectOption({ label: tourName });

  const bubble = page.getByTestId("tour-bubble");
  await expect(bubble).toHaveCount(1);
  await expect(bubble).toHaveAttribute("data-spoken", "true");
  await expect(bubble).toContainText("Words for the first stop.");
  await expect(bubble.getByRole("button", { name: "Prev" })).toBeDisabled();

  const next = bubble.getByRole("button", { name: "Next" });
  const prev = bubble.getByRole("button", { name: "Prev" });
  await expect(prev.locator('svg[aria-hidden="true"]')).toBeVisible();
  await expect(next.locator('svg[aria-hidden="true"]')).toBeVisible();
  await expect(bubble.getByRole("region", { name: "Next stop" })).toHaveText(
    `Next stop: ${b.label}`,
  );
  const buttonStyle = (element: Element) => {
    const style = getComputedStyle(element);
    return [
      style.color,
      style.backgroundColor,
      style.fontSize,
      style.fontWeight,
      style.borderColor,
    ];
  };
  expect(await next.evaluate(buttonStyle)).toEqual(
    await prev.evaluate(buttonStyle),
  );
  const contrast = () =>
    next.evaluate((button) => {
      const style = getComputedStyle(button);
      const canvas = document.createElement("canvas");
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Cannot measure rendered colors.");
      const luminance = (color: string) => {
        context.clearRect(0, 0, 1, 1);
        context.fillStyle = color;
        context.fillRect(0, 0, 1, 1);
        const rgba = context.getImageData(0, 0, 1, 1).data;
        const channels = [...rgba.slice(0, 3)].map((value) => {
          const c = value / 255;
          return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
        });
        return (
          0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2]
        );
      };
      const a = luminance(style.color);
      const b = luminance(style.backgroundColor);
      return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    });
  expect(await contrast()).toBeGreaterThanOrEqual(4.5);
  await next.hover();
  expect(await contrast()).toBeGreaterThanOrEqual(4.5);

  // The bubble sits just below the current stop.
  const stop = page.locator('[data-current-stop="true"]');
  await expect(stop).toContainText(a.label);
  await expect
    .poll(async () => {
      const s = (await stop.boundingBox())!;
      const t = (await bubble.boundingBox())!;
      return t.y > s.y + s.height - 5 && t.y < s.y + s.height + 80;
    })
    .toBe(true);

  // A stop with no words: a plain bubble pointing to the panel, still saying what's next.
  await next.click();
  await expect(page.getByText("Stop 2 of 3")).toBeVisible();
  await expect(bubble).toHaveAttribute("data-spoken", "false");
  await expect(bubble).toContainText("More about this stop in the panel →");
  await expect(bubble.getByRole("region", { name: "Next stop" })).toHaveText(
    `Next stop: ${c.label}`,
  );
  await expect(next).toBeVisible();

  // The last stop: its words, and End tour where Next was.
  await bubble.getByRole("button", { name: "Next" }).click();
  await expect(bubble).toContainText("Closing words.");
  await expect(bubble.getByRole("button", { name: /^Next/ })).toHaveCount(0);
  await expect(bubble.getByRole("region", { name: "Next stop" })).toHaveCount(
    0,
  );
  await expect(bubble.getByRole("button", { name: "End tour" })).toBeVisible();

  await bubble.getByRole("button", { name: "Prev" }).click();
  await expect(page.getByText("Stop 2 of 3")).toBeVisible();
  // Only the last stop offers End tour on the bubble.
  await expect(bubble.getByRole("button", { name: "End tour" })).toHaveCount(0);

  await bubble.getByRole("button", { name: "Next" }).click();
  await bubble.getByRole("button", { name: "End tour" }).click();
  await expect(bubble).toHaveCount(0);
  await expect(page.getByLabel("Tour:")).toHaveValue("");
});

test("long next-stop names wrap and remain keyboard-scrollable on narrow screens", async ({
  page,
  request,
}) => {
  const longName = `A long upcoming waypoint ${"Unbroken".repeat(32)}`;
  await makeTour(request, longName, "Long tour narration. ".repeat(45));
  await page.goto("/");
  await page.getByLabel("Tour:").selectOption({ label: tourName });
  const bubble = page.getByTestId("tour-bubble");
  const nextStop = bubble.getByRole("region", { name: "Next stop" });
  await expect(nextStop).toHaveText(`Next stop: ${longName}`);
  for (const width of [1440, 390, 320]) {
    await page.getByLabel("Tour:").selectOption("");
    await page.setViewportSize({ width, height: 900 });
    await page.getByLabel("Tour:").selectOption({ label: tourName });
    await expect
      .poll(async () =>
        nextStop.evaluate((element) => {
          const rect = element.getBoundingClientRect();
          const pane = element.closest(".react-flow")?.getBoundingClientRect();
          if (!pane) throw new Error("Map pane not found.");
          return (
            rect.left >= pane.left &&
            rect.right <= pane.right &&
            element.scrollWidth <= element.clientWidth
          );
        }),
      )
      .toBe(true);
    const next = bubble.getByRole("button", { name: "Next" });
    await expect(next).toBeVisible();
    await expect
      .poll(() =>
        next.evaluate((element) => {
          const button = element.getBoundingClientRect();
          const pane = element.closest(".react-flow")?.getBoundingClientRect();
          if (!pane) throw new Error("Map pane not found.");
          return (
            button.left >= pane.left &&
            button.right <= pane.right &&
            button.top >= pane.top &&
            button.bottom <= pane.bottom
          );
        }),
      )
      .toBe(true);
    if (width === 320) {
      const narration = bubble.getByRole("region", { name: "Tour narration" });
      await narration.focus();
      await page.keyboard.press("End");
      await expect
        .poll(() => narration.evaluate((element) => element.scrollTop))
        .toBeGreaterThan(0);
      await nextStop.focus();
      await expect(nextStop).toBeFocused();
      await page.keyboard.press("End");
      await expect
        .poll(() => nextStop.evaluate((element) => element.scrollTop))
        .toBeGreaterThan(0);
    }
  }
});

test("the bubble hides while the tour is suspended and comes back on Resume", async ({
  page,
  request,
}) => {
  const [, , , other] = await makeTour(request);
  await page.goto("/");
  await page.getByLabel("Tour:").selectOption({ label: tourName });
  const bubble = page.getByTestId("tour-bubble");
  await expect(bubble).toBeVisible();

  // Click a waypoint that isn't in the tour.
  await page.getByTestId(`rf__node-${other.id}`).click();
  await expect(bubble).toHaveCount(0);
  await expect(
    page.getByTestId("about-this-waypoint").getByRole("heading", {
      name: other.label,
      exact: true,
    }),
  ).toBeVisible();

  // Suspended, the top bar offers Exit instead.
  await expect(page.getByTestId("topbar-exit-tour")).toBeVisible();
  await expect(page.getByRole("button", { name: "New tour" })).toHaveCount(0);
  await page.getByRole("button", { name: /Resume tour/ }).click();
  await expect(bubble).toBeVisible();
  await expect(bubble).toContainText("Words for the first stop.");
});

test("Show whole tour keeps the bubble on the current stop; the top bar's Exit tour removes it", async ({
  page,
  request,
}) => {
  await makeTour(request);
  await page.goto("/");
  await page.getByLabel("Tour:").selectOption({ label: tourName });
  const bubble = page.getByTestId("tour-bubble");
  await expect(bubble).toContainText("Stop 1 of 3");
  await bubble.getByRole("button", { name: "Show whole tour" }).click();
  await expect(
    bubble.getByRole("button", { name: "Back to stop" }),
  ).toBeVisible();
  await bubble.getByRole("button", { name: "Back to stop" }).click();
  await page.getByTestId("topbar-exit-tour").click();
  await expect(bubble).toHaveCount(0);
  await expect(page.getByLabel("Tour:")).toHaveValue("");
});

test("a waypoint's notes are folded in the panel until opened", async ({
  page,
  request,
}) => {
  const label = `Notes Fold ${Date.now()}`;
  const id = `w-notes-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const res = await request.post("/api/waypoints", {
    data: {
      id,
      label,
      type: "Feature",
      description: "Has notes.",
      notes: "A long working aside.",
      position: { x: -2000, y: -2000 },
    },
  });
  expect(res.ok()).toBeTruthy();
  try {
    await page.goto("/");
    await page.getByPlaceholder(/Search/).fill(label);
    const panel = page.getByTestId("about-this-waypoint");
    const notes = panel.getByTestId("waypoint-notes");
    await expect(notes).toBeVisible();
    await expect(notes.getByText("A long working aside.")).toBeHidden();
    await notes.getByText("Notes", { exact: true }).click();
    await expect(notes.getByText("A long working aside.")).toBeVisible();
  } finally {
    await request.delete(`/api/waypoints/${id}`);
  }
});

test("clicking the current stop shows it in the panel, and resumes a suspended tour", async ({
  page,
  request,
}) => {
  const [a, , , other] = await makeTour(request);
  await page.goto("/");
  await page.getByLabel("Tour:").selectOption({ label: tourName });
  const bubble = page.getByTestId("tour-bubble");
  const stop = page.locator('[data-current-stop="true"]');
  await expect(bubble).toBeVisible();

  // Collapsed panel: clicking the current stop opens it on that stop.
  await page.getByTitle("Collapse waypoint panel").click();
  await expect(page.getByTestId("about-this-waypoint")).toHaveCount(0);
  await stop.click();
  const panel = page.getByTestId("about-this-waypoint");
  await expect(panel.getByRole("heading", { name: a.label })).toBeVisible();
  await expect(bubble).toBeVisible();

  // Suspend by clicking a waypoint outside the tour, then click the stop again.
  await page.getByTestId(`rf__node-${other.id}`).click();
  await expect(bubble).toHaveCount(0);
  await expect(
    panel.getByRole("heading", { name: other.label, exact: true }),
  ).toBeVisible();
  await page.getByTestId(`rf__node-${a.id}`).click();
  await expect(bubble).toBeVisible();
  await expect(bubble).toContainText("Stop 1 of 3");
  await expect(
    panel.getByRole("heading", { name: a.label, exact: true }),
  ).toBeVisible();
});
