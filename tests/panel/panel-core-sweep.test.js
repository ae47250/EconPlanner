import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { POST } from "../../app/api/majors/map/route.js";
import { prepareProfile } from "../../scripts/panel/profile.mjs";
import { runtimePolicyBundle } from "../../lib/policy/compat-normalized.js";
import { noPlanPresentation, noPlanStatusLabel } from "../../lib/planning/no-plan-presentation.js";
import { auditDisplayedPlan } from "../helpers/oracle-plan-audit.js";

// Every combination of the four answers that interact most (standing, plan date, graduation pace,
// courses done): 4 x 4 x 4 x 6 = 384 generated students, each checked automatically. All-pairs testing
// (panel-pairwise.test.js) covers the other answers; NIST finds most failures involve one or two answers
// but some need three or more, so the core four are tried in full.
const data = JSON.parse(await readFile(new URL("./students.json", import.meta.url), "utf8"));
const bundle = runtimePolicyBundle();

// Open policy questions the Oracle raises (not defects); same list as the panel oracle test.
const POLICY_REVIEW_CODES = new Set(["REVIEW-ADVANCED-COURSE-PREREQUISITE-CLOSURE", "SCHEDULE_SECTION_FULL_REVIEW"]);
const NO_PLAN_LABELS = new Set(["Needs one more detail", "Not possible", "Change your answers", "More information needed", "Needs advisor attention"]);

const YEARS_LEFT = { freshman: 4, sophomore: 3, junior: 2, senior: 1 };
const startYearOf = date => { const [year, month] = date.split("-").map(Number); return month >= 8 ? year : year - 1; };

function profileFor(index, row) {
  const start = startYearOf(row.planDate);
  const standard = start + YEARS_LEFT[row.standing];
  return {
    id: `pw${index}`,
    standing: row.standing,
    planDate: row.planDate,
    courses: [...new Set([...row.courses, ...row.now])],
    now: row.now,
    ...(row.pace === "one_year_early" ? { pace: "one_year_early" } : {}),
    ...(row.pace === "custom_late" ? { customYear: standard + 1 } : {}),
    ...(row.pace === "custom_early" ? { customYear: standard - 1 } : {}),
    ...(row.credit === "ap" && row.courses.includes("ECO 113") ? { ap: ["ECO 113"] } : {}),
    ...(row.credit === "transfer" && row.courses.includes("ECO 114") ? { transfer: ["ECO 114"] } : {}),
    ...(row.abroad !== "none" ? { abroad: row.abroad.replace("+May", ""), abroadMay: row.abroad.endsWith("+May") } : {}),
    ...(row.reserve ? { reserveWinter: row.reserve } : {}),
    ...(row.overload ? { overload: "2027-WINTER" } : {})
  };
}

// Worked out from the student's answers only, never from the planner (same rules as the panel oracle test).
function expectedHorizon(profile, planId) {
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
function repeatedPhrases(text) {
  const words = text.toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter(Boolean);
  const seen = new Map();
  for (let i = 0; i + 5 <= words.length; i += 1) {
    const phrase = words.slice(i, i + 5).join(" ");
    seen.set(phrase, (seen.get(phrase) || 0) + 1);
  }
  return [...seen].filter(([, count]) => count > 1).map(([phrase]) => phrase);
}

const STANDINGS = ["freshman", "sophomore", "junior", "senior"];
const DATES = ["2026-08-25", "2026-11-22", "2027-01-12", "2027-04-28"];
const PACES = ["standard", "one_year_early", "custom_late", "custom_early"];
const COURSE_SETS = [
  [],
  ["ECO 113", "ECO 114"],
  ["ECO 113", "ECO 114", "MAT 113", "ECO 213"],
  ["ECO 113", "ECO 114", "MAT 121", "ECO 213", "ECO 214", "ECO 257"],
  ["ECO 113", "ECO 114", "MAT 121", "ECO 213", "ECO 214", "ECO 257", "ECO 321", "ECO 161", "ECO 221", "ECO 333"],
  ["BUSN 323", "ECO 113", "ECO 114"]
];

const results = [];
for (const standing of STANDINGS) for (const planDate of DATES) for (const pace of PACES) for (const courses of COURSE_SETS) {
  const start = startYearOf(planDate);
  const standard = start + YEARS_LEFT[standing];
  const profile = {
    id: `core${results.length}`, standing, planDate, courses,
    ...(pace === "one_year_early" ? { pace } : {}),
    ...(pace === "custom_late" ? { customYear: standard + 1 } : {}),
    ...(pace === "custom_early" ? { customYear: standard - 1 } : {})
  };
  const student = prepareProfile(profile, data, bundle);
  const response = await POST(new Request("http://localhost/api/majors/map", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ student })
  }));
  const body = await response.json();
  const program = (body.programs || [])[0] || {};
  results.push({ tag: `${standing} ${planDate} ${pace} [${courses.join(", ") || "none"}]`, profile, student, status: response.status, body, plans: program.economicsPlans || [], planResult: program.economicsPlanResult });
}

test("all 384 core combinations were run", () => assert.equal(results.length, 384));

test("an out-of-range graduation year is refused, and every other student gets an answer", () => {
  const problems = [];
  for (const item of results) {
    const start = startYearOf(item.profile.planDate);
    const outOfRange = item.profile.customYear && (item.profile.customYear <= start || item.profile.customYear > start + 5);
    if (outOfRange) {
      if (item.status !== 422 || item.body.code !== "INVALID_CUSTOM_GRADUATION_INPUT") problems.push(`${item.tag}: expected the graduation-year refusal, got ${item.status}`);
    } else if (item.status !== 200) problems.push(`${item.tag}: status ${item.status} ${item.body.error || ""}`);
  }
  assert.deepEqual(problems, []);
});

test("the Oracle finds no rule violation in any plan, and the planning context matches the student's answers", t => {
  const problems = [];
  let graded = 0;
  for (const item of results.filter(entry => entry.plans.length)) {
    for (const plan of item.plans) {
      const horizon = expectedHorizon(item.profile, plan.id);
      for (const [field, value] of Object.entries(horizon)) {
        if (plan.planningContext[field] !== value) problems.push(`${item.tag} ${plan.id} ${field}: planner ${plan.planningContext[field]}, expected ${value}`);
      }
      const audit = auditDisplayedPlan(item.student, plan, horizon);
      graded += 1;
      for (const violation of audit.violations) problems.push(`${item.tag} ${plan.id}: ${violation.code} at ${violation.objectPath}`);
      for (const review of audit.reviewItems.filter(entry => entry.code !== "RULE_FAMILY_NOT_CHECKED" && !POLICY_REVIEW_CODES.has(entry.code))) problems.push(`${item.tag} ${plan.id}: unexpected review ${review.code}`);
    }
  }
  t.diagnostic(`graded ${graded} plans`);
  assert.ok(graded >= 300, `only ${graded} plans graded`);
  assert.deepEqual(problems, []);
});

test("every no-plan screen has a valid status, says each thing once, and never says 0 terms", t => {
  const problems = [];
  let screens = 0;
  for (const item of results.filter(entry => entry.status === 200 && !entry.plans.length)) {
    screens += 1;
    const result = item.planResult;
    const label = noPlanStatusLabel(result);
    if (!NO_PLAN_LABELS.has(label)) problems.push(`${item.tag}: status ${label}`);
    const view = noPlanPresentation(result.category, result.reason, result.evidence, {});
    const text = [view.title, view.message, ...(result.evidence?.blockingReasons || []).map(reason => reason.message).filter(message => message && message !== view.message)].filter(Boolean).join(" ");
    const repeats = repeatedPhrases(text);
    if (repeats.length) problems.push(`${item.tag}: repeated "${repeats[0]}"`);
    if (/\b0 terms?\b/.test(text)) problems.push(`${item.tag}: says 0 terms: ${text}`);
  }
  t.diagnostic(`${screens} no-plan screens`);
  assert.deepEqual(problems, []);
});
