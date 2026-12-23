import { test, expect } from "@playwright/test";
import { keepPositions } from "./keep-positions";

keepPositions(test);

// The first-visit walkthrough, opened again from the header's **Intro** button
// (app/components/StartHere.tsx; it was called "Start here" until Dec 7).

test.describe("Start here walkthrough", () => {
  for (const width of [320, 375, 1280]) {
    test(`wraps the walkthrough text at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.goto("/");
      const card = page.getByRole("dialog", { name: "Intro", exact: true });
      await expect(card).toBeVisible();
      for (let step = 0; step < 4; step++) {
        await expect
          .poll(async () => {
            const box = await card.boundingBox();
            return !!box && box.x >= 0 && box.x + box.width <= width;
          })
          .toBe(true);
        const body = card.locator("p").nth(1);
        expect(
          await body.evaluate((el) => el.scrollWidth <= el.clientWidth),
        ).toBe(true);
        if (step < 3) await card.getByRole("button", { name: "Next" }).click();
      }
    });
  }

  test("opens on a first visit, steps through, and not again after Done", async ({
    page,
  }) => {
    await page.goto("/");
    const card = page.getByRole("dialog", { name: "Intro", exact: true });
    await expect(card).toBeVisible();
    await expect(card).toContainText("The map");
    await expect(card).toContainText("1 of 4");
    await expect(page.getByTestId("start-here-highlight")).toBeVisible();

    await card.getByRole("button", { name: "Next" }).click();
    await expect(card).toContainText("Tours");

    // Step 3 starts the first tour so the stop's bubble is on screen.
    await card.getByRole("button", { name: "Next" }).click();
    await expect(card).toContainText("Step through a tour");
    await expect(page.getByText(/Stop 1 of/)).toBeVisible();

    await card.getByRole("button", { name: "Back" }).click();
    await expect(card).toContainText("2 of 4");
    await card.getByRole("button", { name: "Next" }).click();
    await card.getByRole("button", { name: "Next" }).click();
    await expect(card).toContainText("Make your own");
    await card.getByRole("button", { name: "Done" }).click();
    await expect(card).toHaveCount(0);
    // The tour it started is left running, ready to step through.
    await expect(page.getByText(/Stop 1 of/)).toBeVisible();

    await page.reload();
    await expect(
      page.getByRole("button", { name: "Intro", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("dialog", { name: "Intro", exact: true }),
    ).toHaveCount(0);
  });

  test("Skip closes it, and the header button replays it", async ({ page }) => {
    await page.goto("/");
    const card = page.getByRole("dialog", { name: "Intro", exact: true });
    await card.getByRole("button", { name: "Skip" }).click();
    await expect(card).toHaveCount(0);

    const intro = page.getByRole("button", { name: "Intro", exact: true });
    await intro.click();
    await expect(card).toContainText("1 of 4");
    await page.keyboard.press("Escape");
    await expect(card).toHaveCount(0);
    await expect(intro).toBeFocused();
  });

  test("Escape closes it without leaving an active tour", async ({ page }) => {
    await page.goto("/");
    const card = page.getByRole("dialog", { name: "Intro", exact: true });
    await card.getByRole("button", { name: "Next" }).click();
    await card.getByRole("button", { name: "Next" }).click();
    await expect(page.getByText(/Stop 1 of/)).toBeVisible();

    await page.keyboard.press("Escape");
    await expect(card).toHaveCount(0);
    await expect(page.getByText(/Stop 1 of/)).toBeVisible();
  });

  test("on an empty map it has two steps and skips the tour ones", async ({
    page,
  }) => {
    await page.route("**/api/data", (route) =>
      route.fulfill({ json: { waypoints: [], edges: [], tours: [] } }),
    );
    await page.goto("/");
    const card = page.getByRole("dialog", { name: "Intro", exact: true });
    await expect(card).toContainText("This map is empty");
    await expect(card).toContainText("1 of 2");
    await card.getByRole("button", { name: "Next" }).click();
    await expect(card).toContainText("Or start from a draft");
    await card.getByRole("button", { name: "Done" }).click();
    await expect(card).toHaveCount(0);
  });
});
