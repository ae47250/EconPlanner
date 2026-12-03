import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";

// Shared by the generated-student tests (tests/panel/panel-pairwise.test.js, panel-core-sweep.test.js).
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
