import { expect, test } from "@playwright/test";
import { resetPlanner, chooseStanding, continueToCourses, generatePlans, setCourseStatus, fixturePlan, openFixtureResult, plannerResultFixture, visitPlan } from "./cp7-helpers.js";

test("both plan views use the same course-moving instructions", async ({ page }) => {
  await openFixtureResult(page, plannerResultFixture({ plans: [fixturePlan(), fixturePlan({ id: "explore-first", label: "Explore first" })] }));
  const firstLine = "Click a course to see where it can move. You can also drag it by the ⠿ handle.";
  const secondLine = "While you drag, green terms are open, amber terms need approval or a check first, and gray terms show why the course can't go there.";
  for (const view of ["compare", "single plan"]) {
    await expect(page.locator(".plan-edit-instructions strong"), view).toHaveText(firstLine);
    await expect(page.locator(".plan-edit-instructions span"), view).toHaveText(secondLine);
    if (view === "compare") await visitPlan(page, "balanced");
  }
});

test("Student readiness explains each displayed status", async ({ page }) => {
  const cases = [
    ["STUDENT_READY", "COMPLETE_STUDENT_READY", "Plan meets the major rules", ""],
    // Owner request 2026-11-27: the sentence comes from the status and names what to confirm.
    ["READY_WITH_CONDITIONS", "COMPLETE_READY_WITH_CONDITIONS", "Needs confirmation", "Before you register, check the notes below."],
    ["ADVISOR_ACTION_REQUIRED", "COMPLETE_ADVISOR_ACTION_REQUIRED", "Needs advisor attention", ""]
  ];
  for (const [readinessStatus, planDisposition, label, explanation] of cases) {
    await openFixtureResult(page, plannerResultFixture({ plans: [fixturePlan({ readinessStatus, planDisposition })] }));
    await expect(page.locator(".result-status-value")).toHaveText(label);
    // A ready plan and an advisor-attention plan with no paperwork have no second sentence (owner-approved 2026-11-29).
    if (explanation) await expect(page.locator(".result-status-reason").first()).toHaveText(explanation);
    else await expect(page.locator(".result-status-reason")).toHaveCount(0);
  }
});

test("with several plans only each plan card carries a status sentence, and a ready plan has none (2026-11-29)", async ({ page }) => {
  await openFixtureResult(page, plannerResultFixture({ plans: [
    fixturePlan({ id: "balanced", readinessStatus: "READY_WITH_CONDITIONS", planDisposition: "COMPLETE_READY_WITH_CONDITIONS" }),
    fixturePlan({ id: "explore-first", label: "Explore the Major", readinessStatus: "STUDENT_READY", planDisposition: "COMPLETE_STUDENT_READY" })
  ] }));
  await expect(page.locator(".result-status-reason")).toHaveCount(0);
  await expect(page.locator('article[data-plan-id="balanced"] .plan-feasibility-meaning')).toHaveText("Before you register, check the notes below.");
  await expect(page.locator('article[data-plan-id="explore-first"] .plan-feasibility-meaning')).toHaveCount(0);
});

test("a junior's custom one-year-early ECO 461 plan displays Needs confirmation", async ({ page }) => {
  await resetPlanner(page);
  await chooseStanding(page, "junior");
  await page.locator("details.more-details > summary").first().click();
  await page.getByLabel("Plan creation date", { exact: true }).fill("2026-11-21");
  await page.getByRole("button", { name: "My expected graduation year is different" }).click();
  await page.getByLabel("When do you expect to graduate?").selectOption("2027");
  await continueToCourses(page);
  await page.locator("details.course-accordion > summary").filter({ hasText: "Other Economics courses" }).click();
  for (const code of ["ECO 113", "ECO 114", "ECO 213", "ECO 214", "MAT 121", "MAT 217", "BUSN 323", "ECO 315", "ECO 337"]) {
    await setCourseStatus(page, code, "Completed");
  }
  await setCourseStatus(page, "ECO 333", "Taking now");
  const response = await generatePlans(page);
  const result = (await response.json()).programs.find(item => item.program.id === "economics-base");
  expect(result.economicsPlans[0].readinessStatus).toBe("READY_WITH_CONDITIONS");
  await expect(page.locator(".result-status-value")).toHaveText("Needs confirmation");
  await expect(page.locator(".result-status-reason").first()).toHaveText("Before you register, confirm your senior standing in the notes below. The notes also list paperwork to file.");
  await expect(page.locator(".comparison-course-status > p").first()).toContainText("Class standingJunior (custom graduation year)");
  await expect(page.locator(".comparison-student strong")).toHaveText("Junior (custom graduation year)");
  const balanced = page.locator('article[data-plan-id="balanced"]');
  await balanced.locator("summary").filter({ hasText: "Major requirements checklist" }).click();
  // Both count as electives; which numbered slot each lands in is not a rule.
  const electives = balanced.locator('[data-requirement-checklist-id^="eco-elective-"]');
  await expect(electives.filter({ hasText: "ECO 337" })).toHaveCount(1);
  await expect(electives.filter({ hasText: "ECO 333" })).toHaveCount(1);
  await expect(electives.filter({ hasText: "ECO 333" })).toContainText("Taking now");
});

test("comparison header names both standard and selected early targets, and tab uses EconPlanner", async ({ page }) => {
  await resetPlanner(page);
  await expect(page).toHaveTitle("EconPlanner");
  await chooseStanding(page, "sophomore");
  await page.locator("details.more-details > summary").first().click();
  await page.getByLabel("Plan creation date", { exact: true }).fill("2026-11-21");
  await page.getByRole("button", { name: "I’d like to graduate one year early", exact: true }).click();
  await continueToCourses(page);
  await setCourseStatus(page, "ECO 113", "Completed");
  await setCourseStatus(page, "ECO 114", "Taking now");
  const response = await generatePlans(page);
  const body = await response.json();
  const result = body.programs.find(item => item.program.id === "economics-base");
  assertEarlyPlan(result);
  await expect(page.locator(".comparison-student")).toContainText("Graduation target: May 2029 (one year early: May 2028)");
  await expect(page.locator(".comparison-course-status")).toContainText("May 2029 (one year early: May 2028)");
  await expect(page.locator(".comparison-course-status > p").first()).toContainText("Class standingSophomore (graduating one year early)");
  await expect(page.locator(".comparison-student strong")).toHaveText("Sophomore (graduating one year early)");
});

function assertEarlyPlan(result) {
  expect(result.economicsPlans.some(plan => plan.id === "one-year-early" && plan.planningContext.expectedGraduationTerm === "Spring/May 2028")).toBe(true);
}

test("AP or exam credit advisor status includes a visible Why line", async ({ page }) => {
  await resetPlanner(page);
  await chooseStanding(page, "freshman");
  await page.locator("details.more-details > summary").first().click();
  await page.getByLabel("Plan creation date", { exact: true }).fill("2026-11-21");
  await continueToCourses(page);
  for (const code of ["ECO 113", "ECO 114"]) {
    await setCourseStatus(page, code, "Completed");
    const course = page.locator(`#course-${code.toLowerCase().replace(" ", "-")}`);
    await course.getByRole("button", { name: "Transfer or AP credit?" }).click();
    await course.getByRole("button", { name: "AP or exam credit" }).click();
  }
  await generatePlans(page);
  await expect(page.locator(".result-status-value")).toContainText("Needs advisor attention");
  await expect(page.locator(".result-status-reason").last()).toContainText("Why: Your advisor needs to confirm that your AP credit for ECO 113 and ECO 114 counts toward the major.");
  await expect(page.locator(".comparison-course-status > p").first()).toContainText("Class standingFreshman");
  await expect(page.locator(".comparison-student strong")).toHaveText("Freshman");
  await expect(page.locator(".comparison-course-status strong").filter({ hasText: "Study abroad" })).toHaveCount(0);
  await expect(page.locator(".comparison-student")).not.toContainText("Study abroad:");
  const balanced = page.locator('article[data-plan-id="balanced"]');
  await balanced.locator("summary").filter({ hasText: "Things to keep in mind" }).click();
  await expect(balanced.locator(".upfront-conditions h3").filter({ hasText: "Check with your advisor" })).toBeVisible();
  await expect(balanced.locator("[data-plan-conditions]")).toContainText("Confirm with your advisor that your AP credit for ECO 113 and ECO 114 counts.");
  await balanced.locator("summary").filter({ hasText: "Major requirements checklist" }).click();
  for (const code of ["eco-113", "eco-114"]) {
    await expect(balanced.locator(`[data-requirement-checklist-id="${code}"]`)).toContainText("AP credit");
  }
  await expect(balanced).not.toContainText("Based on your class year, your catalog year is likely");
});

test("selected study abroad appears in the result summary and top strip", async ({ page }) => {
  await resetPlanner(page);
  await chooseStanding(page, "sophomore");
  await page.locator("details.more-details > summary").first().click();
  await page.getByLabel("Plan creation date", { exact: true }).fill("2026-11-21");
  await page.locator("details.more-details > summary").filter({ hasText: "Adjust your schedule" }).click();
  await page.getByRole("button", { name: "I plan to study abroad during my junior year" }).click();
  await page.getByLabel("Study-abroad term").selectOption("winter-2028");
  await page.getByLabel("Also reserve the following May").check();
  await expect(page.locator(".cp7-summary")).toContainText("No Economics courses in Winter 2028 and May 2028");
  await continueToCourses(page);
  await generatePlans(page);
  await expect(page.locator(".comparison-course-status > p").filter({ hasText: "Study abroad" })).toHaveText("Study abroadWinter 2028 and May 2028");
  await expect(page.locator(".comparison-student")).toContainText("Study abroad: Winter 2028 and May 2028");
});

test("completed course shows its prerequisite review as soon as both statuses are chosen", async ({ page }) => {
  await resetPlanner(page);
  await chooseStanding(page, "sophomore");
  await continueToCourses(page);
  await setCourseStatus(page, "ECO 214", "Completed");
  await setCourseStatus(page, "MAT 113", "Completed");
  const advanced = page.locator("#course-eco-214");
  await expect(advanced.getByText("ECO 214 is marked completed, but ECO 114 is not marked. Mark it, or your advisor will check.")).toBeVisible();
  await setCourseStatus(page, "ECO 114", "Taking now");
  await expect(advanced.getByText("ECO 214 is marked completed, but ECO 114 is marked Taking now. Fix one of them, or your advisor will check.")).toBeVisible();
  await setCourseStatus(page, "ECO 114", "Completed");
  await expect(advanced.getByText(/ECO 214 is marked completed/)).toHaveCount(0);
});

test("Student readiness Why line names the additional prerequisite", async ({ page }) => {
  await resetPlanner(page);
  await chooseStanding(page, "sophomore");
  await continueToCourses(page);
  await setCourseStatus(page, "ECO 214", "Completed");
  await generatePlans(page);
  await expect(page.locator(".result-status-value")).toHaveText("Needs advisor attention");
  await expect(page.locator(".result-status-reason").last()).toContainText("Your plan has ECO 114 in Winter 2027 and MAT 113 (or MAT 121) in Fall 2027. If you already took them, mark them Completed.");
});
