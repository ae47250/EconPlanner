import { test, expect } from "@playwright/test";
import { PLANNER_URL, courseStatusGroup } from "./cp7-helpers.js";

// Smoke checks for two WCAG 2.2 level AA rules the automatic scan (axe) cannot make:
// 2.1.1 Keyboard: with real key presses only, a student can reach and use the main controls
//   (pick standing, mark courses, generate plans, open a course's Change menu, reach the PDF button).
// 1.4.10 Reflow: at 320 CSS px wide and at 200% page zoom, no page scrolls sideways and the main
//   buttons are on screen and not covered.
// Not covered: focus visibility, Shift+Tab, Safari/Firefox, screen readers, text-only resize,
// scrollers inside a box (e.g. the progress bar). Chrome only.

const MAX_TABS = 80;

// Presses Tab until the target has focus. Fails if Tab never reaches it (a keyboard trap or a
// control a keyboard user cannot reach).
async function tabTo(page, target, label) {
  await expect(target, `${label} is not on the page`).toBeVisible();
  for (let presses = 0; presses < MAX_TABS; presses += 1) {
    if (await target.evaluate(element => element === document.activeElement)) return;
    await page.keyboard.press("Tab");
  }
  throw new Error(`Tab never reached ${label} after ${MAX_TABS} presses`);
}

async function freshStart(page) {
  await page.goto(PLANNER_URL);
  await expect(page.locator(".planner-loading")).toHaveCount(0, { timeout: 10000 });
  await page.evaluate(() => { window.localStorage.clear(); window.sessionStorage.clear(); });
  await page.reload();
  await expect(page.getByRole("heading", { name: "Where are you in your degree?" })).toBeVisible();
}

async function expectNoSidewaysScroll(page, where) {
  const sizes = await page.evaluate(() => ({ content: document.documentElement.scrollWidth, viewport: window.innerWidth }));
  expect(sizes.content, `${where}: page is wider than the screen`).toBeLessThanOrEqual(sizes.viewport + 1);
}

async function expectOnScreenHorizontally(page, locator, where) {
  await locator.scrollIntoViewIfNeeded();
  const box = await locator.boundingBox();
  const width = await page.evaluate(() => window.innerWidth);
  expect(box, `${where}: not visible`).not.toBeNull();
  expect(box.x, `${where}: cut off on the left`).toBeGreaterThanOrEqual(-1);
  expect(box.x + box.width, `${where}: cut off on the right`).toBeLessThanOrEqual(width + 1);
  const covered = await locator.evaluate(element => {
    const rect = element.getBoundingClientRect();
    const top = document.elementFromPoint(rect.x + rect.width / 2, Math.min(Math.max(rect.y + rect.height / 2, 0), window.innerHeight - 1));
    return !(top === element || element.contains(top));
  });
  expect(covered, `${where}: something covers the button`).toBe(false);
}

test("a student can generate a plan and open a course change menu using only the keyboard", async ({ page }) => {
  test.setTimeout(180000);
  await freshStart(page);

  const sophomore = page.getByRole("group", { name: "Class standing" }).getByRole("button", { name: /Sophomore/ });
  await tabTo(page, sophomore, "the Sophomore button");
  await page.keyboard.press("Space");
  await expect(sophomore).toHaveAttribute("aria-pressed", "true");

  const toCourses = page.getByRole("button", { name: "Continue to your courses" });
  await tabTo(page, toCourses, "Continue to your courses");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Which courses have you finished or are taking now?" })).toBeVisible();

  for (const code of ["ECO 113", "ECO 114"]) {
    const completed = courseStatusGroup(page, code).getByRole("button", { name: "Completed" });
    await tabTo(page, completed, `${code} Completed`);
    await page.keyboard.press("Enter");
    await expect(completed).toHaveAttribute("aria-pressed", "true");
  }

  const generate = page.getByRole("button", { name: "Generate my plans" });
  await tabTo(page, generate, "Generate my plans");
  const response = page.waitForResponse(item => item.url().endsWith("/api/majors/map") && item.request().method() === "POST");
  await page.keyboard.press("Enter");
  expect((await response).status()).toBe(200);
  await expect(page.locator(".comparison-page")).toBeVisible({ timeout: 60000 });

  // Open a course's change menu and choose a different course, all by keyboard.
  const change = page.locator('.comparison-editable-course button[aria-label^="Change "]:not([disabled])').first();
  await tabTo(page, change, "a course's Change button");
  await page.keyboard.press("Enter");
  const choice = page.locator(".course-change-panel:visible").locator("[data-change-choice], [data-change-swaps]").first();
  await expect(choice).toBeVisible();
  await tabTo(page, choice, "the first choice in the change menu");
  await expect(choice).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(change).toBeFocused();

  // The PDF download button is reachable too.
  const pdf = page.getByRole("button", { name: /^Download PDF Report/ }).first();
  await tabTo(page, pdf, "a PDF button");
  await expect(pdf).toBeFocused();
});

for (const view of [
  { name: "320 pixels wide (phone, or 400% zoom)", width: 320, height: 256, scale: 1 },
  { name: "200% zoom on a laptop screen", width: 640, height: 400, scale: 2 }
]) {
  test(`no sideways scrolling and main buttons on screen at ${view.name}`, async ({ browser }) => {
    test.setTimeout(180000);
    const context = await browser.newContext({ viewport: { width: view.width, height: view.height }, deviceScaleFactor: view.scale });
    const page = await context.newPage();
    await freshStart(page);
    await expectNoSidewaysScroll(page, "About you");

    await page.getByRole("group", { name: "Class standing" }).getByRole("button", { name: /Sophomore/ }).click();
    await expectOnScreenHorizontally(page, page.getByRole("button", { name: "Continue to your courses" }), "Continue to your courses");
    await page.getByRole("button", { name: "Continue to your courses" }).click();
    await expect(page.getByRole("heading", { name: "Which courses have you finished or are taking now?" })).toBeVisible();
    await expectNoSidewaysScroll(page, "Your courses");
    await courseStatusGroup(page, "ECO 113").getByRole("button", { name: "Completed" }).click();
    await expectOnScreenHorizontally(page, page.getByRole("button", { name: "Generate my plans" }), "Generate my plans");

    const response = page.waitForResponse(item => item.url().endsWith("/api/majors/map") && item.request().method() === "POST");
    await page.getByRole("button", { name: "Generate my plans" }).click();
    expect((await response).status()).toBe(200);
    await expect(page.locator(".comparison-page")).toBeVisible({ timeout: 60000 });
    await expectNoSidewaysScroll(page, "Your plans");
    await expectOnScreenHorizontally(page, page.locator('.comparison-editable-course button[aria-label^="Change "]:not([disabled])').first(), "a Change button");
    await expectOnScreenHorizontally(page, page.getByRole("button", { name: /^Download PDF Report/ }).first(), "a PDF button");
    await page.locator('.comparison-editable-course button[aria-label^="Change "]:not([disabled])').first().click();
    const firstChoice = page.locator("[data-change-choice]").first();
    await expectOnScreenHorizontally(page, firstChoice, "the first choice in the change menu");
    await expectNoSidewaysScroll(page, "Change menu open");
    await context.close();
  });
}
