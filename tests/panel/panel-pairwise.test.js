import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { POST } from "../../app/api/majors/map/route.js";
import { prepareProfile } from "../../scripts/panel/profile.mjs";
import { runtimePolicyBundle } from "../../lib/policy/compat-normalized.js";
import { noPlanPresentation, noPlanStatusLabel } from "../../lib/planning/no-plan-presentation.js";
import { auditDisplayedPlan } from "../helpers/oracle-plan-audit.js";
import { allPairs } from "../helpers/pairwise.js";

// Generated students: every pair of answer values below is tried together at least once (all-pairs
// combinatorial testing, NIST). The 51 hand-written panel students cover chosen cases; these cover
// combinations nobody picked by hand. Each result is checked automatically.
const data = JSON.parse(await readFile(new URL("./students.json", import.meta.url), "utf8"));
const bundle = runtimePolicyBundle();

const FACTORS = {
  standing: ["freshman", "sophomore", "junior", "senior"],
  planDate: ["2026-08-25", "2026-11-22", "2027-01-12", "2027-04-28"],
  pace: ["standard", "one_year_early", "custom_late", "custom_early"],
  courses: [
    [],
    ["ECO 113", "ECO 114"],
    ["ECO 113", "ECO 114", "MAT 113", "ECO 213"],
    ["ECO 113", "ECO 114", "MAT 121", "ECO 213", "ECO 214", "ECO 257"],
    ["ECO 113", "ECO 114", "MAT 121", "ECO 213", "ECO 214", "ECO 257", "ECO 321", "ECO 161", "ECO 221", "ECO 333"],
    ["BUSN 323", "ECO 113", "ECO 114"]
  ],
  now: [[], ["ECO 213"], ["MAT 217"]],
  credit: ["none", "ap", "transfer"],
  abroad: ["none", "2027-WINTER", "2027-FALL", "2027-WINTER+May"],
  reserve: [0, 1, 2],
  overload: [false, true]
};

// Open policy questions the Oracle raises (not defects); same list as the panel oracle test.
const POLICY_REVIEW_CODES = new Set(["REVIEW-ADVANCED-COURSE-PREREQUISITE-CLOSURE", "SCHEDULE_SECTION_FULL_REVIEW"]);
// Known Oracle-versus-planner disagreement waiting for the owner (reported Dec 1, 2026): a course marked
// Taking now that fills no requirement (here MAT 217 when ECO 257 is already done) has no requirement,
// but the Oracle expects every course in a plan to fill one.
const KNOWN_DISAGREEMENTS = new Map([
  ["20:balanced", ["COURSE_REQUIREMENT_ID_REQUIRED"]]
]);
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

const rows = allPairs(FACTORS);
const results = [];
for (const [index, row] of rows.entries()) {
  const profile = profileFor(index, row);
  const student = prepareProfile(profile, data, bundle);
  const response = await POST(new Request("http://localhost/api/majors/map", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ student })
  }));
  const body = await response.json();
  const program = (body.programs || [])[0] || {};
  results.push({ index, row, profile, student, status: response.status, body, plans: program.economicsPlans || [], planResult: program.economicsPlanResult });
}

test("every pair of answer values is covered by at least one generated student", t => {
  const names = Object.keys(FACTORS);
  const missing = [];
  for (let x = 0; x < names.length; x += 1) for (let y = x + 1; y < names.length; y += 1)
    for (const a of FACTORS[names[x]]) for (const b of FACTORS[names[y]])
      if (!rows.some(row => row[names[x]] === a && row[names[y]] === b)) missing.push(`${names[x]}=${JSON.stringify(a)} with ${names[y]}=${JSON.stringify(b)}`);
  t.diagnostic(`${rows.length} generated students`);
  assert.deepEqual(missing, []);
});

test("an out-of-range graduation year is refused, and every other student gets an answer", () => {
  const problems = [];
  for (const item of results) {
    const start = startYearOf(item.profile.planDate);
    const outOfRange = item.profile.customYear && (item.profile.customYear <= start || item.profile.customYear > start + 5);
    if (outOfRange) {
      if (item.status !== 422 || item.body.code !== "INVALID_CUSTOM_GRADUATION_INPUT") problems.push(`${item.index}: expected the graduation-year refusal, got ${item.status} ${item.body.code || ""}`);
    } else if (item.status !== 200) problems.push(`${item.index}: status ${item.status} ${item.body.error || ""}`);
  }
  assert.deepEqual(problems, []);
});

test("the Oracle finds no rule violation in any plan a generated student gets", t => {
  const problems = [];
  const disagreements = new Map();
  let graded = 0;
  for (const item of results.filter(entry => entry.plans.length)) {
    for (const plan of item.plans) {
      const horizon = expectedHorizon(item.profile, plan.id);
      const key = `${item.index}:${plan.id}`;
      for (const [field, value] of Object.entries(horizon)) {
        if (plan.planningContext[field] !== value) problems.push(`${key} ${field}: planner ${plan.planningContext[field]}, expected ${value}`);
      }
      const audit = auditDisplayedPlan(item.student, plan, horizon);
      graded += 1;
      const codes = audit.violations.map(entry => entry.code);
      if (codes.length) disagreements.set(key, codes);
      for (const review of audit.reviewItems.filter(entry => entry.code !== "RULE_FAMILY_NOT_CHECKED")) {
        if (!POLICY_REVIEW_CODES.has(review.code)) problems.push(`${key}: unexpected review ${review.code}`);
        else t.diagnostic(`open policy question on ${key}: ${review.code}`);
      }
    }
  }
  for (const [key, codes] of disagreements) t.diagnostic(`known disagreement on ${key}: ${codes.join(", ")}`);
  t.diagnostic(`graded ${graded} plans`);
  assert.deepEqual(problems, []);
  assert.deepEqual([...disagreements].sort(), [...KNOWN_DISAGREEMENTS].sort(), "Oracle findings changed");
});

test("every no-plan screen has a valid status and says each thing once", () => {
  const problems = [];
  for (const item of results.filter(entry => entry.status === 200 && !entry.plans.length)) {
    const result = item.planResult;
    const label = noPlanStatusLabel(result);
    if (!NO_PLAN_LABELS.has(label)) problems.push(`${item.index}: status ${label}`);
    const view = noPlanPresentation(result.category, result.reason, result.evidence, {});
    const text = [view.title, view.message, ...(result.evidence?.blockingReasons || []).map(reason => reason.message).filter(message => message && message !== view.message)].filter(Boolean).join(" ");
    const repeats = repeatedPhrases(text);
    if (repeats.length) problems.push(`${item.index}: repeated "${repeats[0]}" in: ${text}`);
  }
  assert.deepEqual(problems, []);
});
