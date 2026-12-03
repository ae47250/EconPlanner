import test from "node:test";
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { POST } from "../../app/api/majors/map/route.js";
import { prepareProfile } from "../../scripts/panel/profile.mjs";
import { noPlanPresentation, noPlanStatusLabel } from "../../lib/planning/no-plan-presentation.js";
import { auditDisplayedPlan } from "./oracle-plan-audit.js";

// Shared by the generated-student tests (tests/panel/panel-pairwise.test.js, panel-core-sweep.test.js,
// panel-next-year-sweep.test.js, panel-follow-plan.test.js).
export const YEARS_LEFT = { freshman: 4, sophomore: 3, junior: 2, senior: 1 };
export const startYearOf = date => { const [year, month] = date.split("-").map(Number); return month >= 8 ? year : year - 1; };
export const POLICY_REVIEW_CODES = new Set(["REVIEW-ADVANCED-COURSE-PREREQUISITE-CLOSURE", "SCHEDULE_SECTION_FULL_REVIEW"]);
export const NO_PLAN_LABELS = new Set(["Needs one more detail", "Not possible", "Change your answers", "More information needed", "Needs advisor attention"]);

export function customYearOutOfRange(profile) {
  const start = startYearOf(profile.planDate);
  return Boolean(profile.customYear) && (profile.customYear <= start || profile.customYear > start + 5);
}

// The planning context worked out from the student's own answers only, never from the planner.
// Judgement: the academic year starts in August; transfer students and June-July dates are not generated.
export function expectedHorizon(profile, planId) {
  const startYear = startYearOf(profile.planDate);
  const standard = startYear + YEARS_LEFT[profile.standing];
  const expectedGraduationYear = profile.customYear ? Number(profile.customYear) : planId === "one-year-early" ? standard - 1 : standard;
  const accelerated = expectedGraduationYear < standard;
  return {
    startYear,
    expectedGraduationYear,
    remainingYears: expectedGraduationYear - startYear,
    expectedGraduationTerm: `Spring/May ${expectedGraduationYear}`,
    acceleratedPlanAssumesSeniorStanding: accelerated,
    projectedSeniorStandingAcademicYear: accelerated ? `${expectedGraduationYear - 1}/${expectedGraduationYear}` : null,
    entryAcademicYearStart: startYear - (4 - YEARS_LEFT[profile.standing]),
    effectiveStanding: profile.standing,
    planCreationDate: profile.planDate,
    planningPace: planId === "one-year-early" ? "one_year_early" : "standard",
    isTransferStudent: false,
    customGraduationEnabled: Boolean(profile.customYear)
  };
}

// Any five-word phrase said twice on one screen breaks "say each thing once".
export function repeatedPhrases(text) {
  const words = text.toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter(Boolean);
  const seen = new Map();
  for (let i = 0; i + 5 <= words.length; i += 1) {
    const phrase = words.slice(i, i + 5).join(" ");
    seen.set(phrase, (seen.get(phrase) || 0) + 1);
  }
  return [...seen].filter(([, count]) => count > 1).map(([phrase]) => phrase);
}

// Each generated student's outcome (status, plans, or the no-plan reason) is recorded in a file and any
// change fails, so a planner that quietly stops producing plans is caught. After an intended change,
// rerun with UPDATE_GENERATED_OUTCOMES=1 and list every changed line in the PR.
export async function checkRecordedOutcomes(fileUrl, items) {
  const actual = Object.fromEntries(items.map(item => [item.tag, item.status !== 200 ? `refused ${item.body.code}`
    : item.plans.length ? `plans ${item.plans.map(plan => plan.id).sort().join(", ")}`
    : `no plan ${item.planResult?.reason}`]));
  if (process.env.UPDATE_GENERATED_OUTCOMES === "1") await writeFile(fileUrl, `${JSON.stringify(actual, null, 1)}\n`);
  const recorded = JSON.parse(await readFile(fileUrl, "utf8"));
  const changed = Object.keys({ ...recorded, ...actual }).filter(key => recorded[key] !== actual[key])
    .map(key => `${key}: recorded ${recorded[key] ?? "nothing"}, now ${actual[key] ?? "nothing"}`);
  assert.deepEqual(changed, []);
}

// The cause sentences a no-plan screen prints under its heading, in the same way as
// app/components/PlanComparisonScreen.js (the evidence message, then each blocking reason).
// Owner decision 2026-12-01: a no-plan screen shows one cause.
export function noPlanCauseLines(result, view) {
  const evidence = result?.evidence || {};
  // On some screens the main message is itself a cause (saved room, overload, ECO 461, unmarked
  // prerequisite); count it when it is the evidence message or one of the listed causes.
  const mainIsCause = Boolean(view.message) && (evidence.message === view.message
    || (evidence.blockingReasons || []).some(reason => reason.message === view.message));
  return [
    mainIsCause ? view.message : null,
    evidence.message && evidence.message !== view.message ? evidence.message : null,
    ...(evidence.blockingReasons || []).filter(reason => reason.message && reason.message !== view.message).map(reason => reason.message)
  ].filter(Boolean);
}

// Every sentence a no-plan screen prints, in order (heading, main message, then the causes).
export function noPlanScreenText(result, view) {
  const causes = noPlanCauseLines(result, view).filter(line => line !== view.message);
  return [view.title, view.message, ...causes].filter(Boolean).join(" ");
}

// Owner decision 2026-12-01: the same advice is not repeated. "Advisor" may appear once per screen.
export function advisorMentions(text) {
  return (String(text).match(/\badvisor\b/gi) || []).length;
}

// Sends one generated student through the planner endpoint the screen uses and keeps everything a check needs.
export async function planFor(profile, data, bundle, tag) {
  const student = prepareProfile(profile, data, bundle);
  const response = await POST(new Request("http://localhost/api/majors/map", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ student })
  }));
  const body = await response.json();
  const program = (body.programs || [])[0] || {};
  return { tag, profile, student, status: response.status, body, plans: program.economicsPlans || [], planResult: program.economicsPlanResult };
}

// Every combination of standing, plan date, graduation pace and courses done, each checked automatically.
export const SWEEP_STANDINGS = ["freshman", "sophomore", "junior", "senior"];
export const SWEEP_PACES = ["standard", "one_year_early", "custom_late", "custom_early"];
export const SWEEP_COURSE_SETS = [
  [],
  ["ECO 113", "ECO 114"],
  ["ECO 113", "ECO 114", "MAT 113", "ECO 213"],
  ["ECO 113", "ECO 114", "MAT 121", "ECO 213", "ECO 214", "ECO 257"],
  ["ECO 113", "ECO 114", "MAT 121", "ECO 213", "ECO 214", "ECO 257", "ECO 321", "ECO 161", "ECO 221", "ECO 333"],
  ["BUSN 323", "ECO 113", "ECO 114"]
];

export async function runSweep(dates, data, bundle) {
  const results = [];
  for (const standing of SWEEP_STANDINGS) for (const planDate of dates) for (const pace of SWEEP_PACES) for (const courses of SWEEP_COURSE_SETS) {
    const standard = startYearOf(planDate) + YEARS_LEFT[standing];
    const profile = {
      id: `sweep${results.length}`, standing, planDate, courses,
      ...(pace === "one_year_early" ? { pace } : {}),
      ...(pace === "custom_late" ? { customYear: standard + 1 } : {}),
      ...(pace === "custom_early" ? { customYear: standard - 1 } : {})
    };
    results.push(await planFor(profile, data, bundle, `${standing} ${planDate} ${pace} [${courses.join(", ") || "none"}]`));
  }
  return results;
}

// Checks every plan with the Oracle (and its planning context against the student's own answers).
export function oracleProblems(items) {
  const problems = [];
  let graded = 0;
  for (const item of items) for (const plan of item.plans) {
    const horizon = expectedHorizon(item.profile, plan.id);
    for (const [field, value] of Object.entries(horizon)) {
      if (plan.planningContext[field] !== value) problems.push(`${item.tag} ${plan.id} ${field}: planner ${plan.planningContext[field]}, expected ${value}`);
    }
    const audit = auditDisplayedPlan(item.student, plan, horizon);
    graded += 1;
    for (const violation of audit.violations) problems.push(`${item.tag} ${plan.id}: ${violation.code} at ${violation.objectPath}`);
    for (const review of audit.reviewItems.filter(entry => entry.code !== "RULE_FAMILY_NOT_CHECKED" && !POLICY_REVIEW_CODES.has(entry.code))) problems.push(`${item.tag} ${plan.id}: unexpected review ${review.code}`);
  }
  return { problems, graded };
}

// The owner's no-plan decisions, checked on every no-plan screen.
export function noPlanScreenProblems(items) {
  const problems = [];
  let screens = 0;
  for (const item of items.filter(entry => entry.status === 200 && !entry.plans.length)) {
    screens += 1;
    const result = item.planResult;
    const label = noPlanStatusLabel(result);
    if (!NO_PLAN_LABELS.has(label)) problems.push(`${item.tag}: status ${label}`);
    const view = noPlanPresentation(result.category, result.reason, result.evidence, {});
    const text = noPlanScreenText(result, view);
    const causes = noPlanCauseLines(result, view);
    const advisor = advisorMentions(text);
    const repeats = repeatedPhrases(text);
    if (advisor > 1) problems.push(`${item.tag}: says advisor ${advisor} times: ${text}`);
    if (causes.length > 1) problems.push(`${item.tag}: ${causes.length} causes: ${causes.join(" | ")}`);
    if (repeats.length) problems.push(`${item.tag}: repeated "${repeats[0]}"`);
    if (/\b0 terms?\b/.test(text)) problems.push(`${item.tag}: says 0 terms: ${text}`);
  }
  return { problems, screens };
}

// The five checks every sweep runs.
export function sweepTests(results, { expected, minGraded, outcomesFile }) {
  test(`all ${expected} combinations were run`, () => assert.equal(results.length, expected));
  test("an out-of-range graduation year is refused, and every other student gets an answer", () => {
    const problems = [];
    for (const item of results) {
      if (customYearOutOfRange(item.profile)) {
        if (item.status !== 422 || item.body.code !== "INVALID_CUSTOM_GRADUATION_INPUT") problems.push(`${item.tag}: expected the graduation-year refusal, got ${item.status}`);
      } else if (item.status !== 200) problems.push(`${item.tag}: status ${item.status} ${item.body.error || ""}`);
    }
    assert.deepEqual(problems, []);
  });
  test("the Oracle finds no rule violation in any plan, and the planning context matches the student's answers", t => {
    const { problems, graded } = oracleProblems(results.filter(entry => entry.plans.length));
    t.diagnostic(`graded ${graded} plans`);
    assert.ok(graded >= minGraded, `only ${graded} plans graded`);
    assert.deepEqual(problems, []);
  });
  test("every no-plan screen has a valid status, one cause, says each thing once, and never says 0 terms", t => {
    const { problems, screens } = noPlanScreenProblems(results);
    t.diagnostic(`${screens} no-plan screens`);
    assert.deepEqual(problems, []);
  });
  test("every generated student's outcome matches the recorded outcome", async () => {
    await checkRecordedOutcomes(outcomesFile, results);
  });
}
