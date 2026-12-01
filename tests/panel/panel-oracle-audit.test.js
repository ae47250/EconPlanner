import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { POST } from "../../app/api/majors/map/route.js";
import { prepareProfile } from "../../scripts/panel/profile.mjs";
import { runtimePolicyBundle } from "../../lib/policy/compat-normalized.js";
import { auditDisplayedPlan } from "../helpers/oracle-plan-audit.js";

// Every plan the app generates for the 50 fictional panel students is graded by the independent Oracle.
// The panel reads the words; this test checks the rules.
const data = JSON.parse(await readFile(new URL("./students.json", import.meta.url), "utf8"));
const bundle = runtimePolicyBundle();

// Exactly the plans the panel produces today. The other 15 students get no plan (Not possible or
// Needs one more detail); whether they should is outside what the Oracle can judge.
const EXPECTED_PLANS = [
  "01:balanced", "01:explore-first", "02:balanced", "02:explore-first", "02:one-year-early",
  "03:balanced", "03:explore-first", "05:balanced", "05:explore-first", "07:balanced",
  "08:balanced", "08:one-year-early", "09:balanced", "10:balanced", "11:balanced", "12:balanced",
  "13:balanced", "14:balanced", "15:balanced", "16:balanced", "17:balanced", "18:balanced",
  "19:balanced", "19:explore-first", "21:balanced", "22:balanced", "23:balanced", "24:balanced",
  "25:balanced", "26:balanced", "27:balanced", "28:balanced", "30:balanced", "32:balanced",
  "36:balanced", "39:balanced", "42:balanced", "44:balanced", "46:balanced", "46:explore-first",
  "47:balanced", "47:explore-first", "48:balanced", "48:explore-first", "49:balanced", "49:explore-first"
];

// Open policy questions, not defects. Each is pinned to the plans that raise it today.
const EXPECTED_REVIEWS = {
  "16:balanced": ["REVIEW-ADVANCED-COURSE-PREREQUISITE-CLOSURE"],
  "17:balanced": ["REVIEW-ADVANCED-COURSE-PREREQUISITE-CLOSURE", "REVIEW-ADVANCED-COURSE-PREREQUISITE-CLOSURE"],
  "32:balanced": ["REVIEW-ADVANCED-COURSE-PREREQUISITE-CLOSURE"],
  "42:balanced": ["SCHEDULE_SECTION_FULL_REVIEW"]
};
// While REVIEW-ADVANCED-COURSE-PREREQUISITE-CLOSURE is open, the Oracle skips schedule, term-load and
// graduation-timing checks for these plans.
const PARTLY_UNCHECKED = ["16:balanced", "17:balanced", "32:balanced"];

// The graduation horizon is worked out here from the student's own answers, never taken from the planner.
// Judgement: the academic year starts in August; every panel plan date fits that rule.
const YEARS_LEFT = { freshman: 4, sophomore: 3, junior: 2, senior: 1 };
function expectedHorizon(profile, planId) {
  const [year, month] = (profile.planDate || "2026-11-22").split("-").map(Number);
  const startYear = month >= 8 ? year : year - 1;
  const standard = startYear + YEARS_LEFT[profile.standing];
  const expectedGraduationYear = profile.customYear ? Number(profile.customYear)
    : planId === "one-year-early" ? standard - 1 : standard;
  return {
    startYear,
    expectedGraduationYear,
    remainingYears: expectedGraduationYear - startYear,
    acceleratedPlanAssumesSeniorStanding: expectedGraduationYear < standard,
    expectedGraduationTerm: `Spring/May ${expectedGraduationYear}`
  };
}

async function generate(profile) {
  const student = prepareProfile(profile, data, bundle);
  const response = await POST(new Request("http://localhost/api/majors/map", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ student })
  }));
  assert.equal(response.status, 200, `student ${profile.id}: generate returned ${response.status}`);
  const body = await response.json();
  const plans = [...new Map((body.programs || []).flatMap(item => item.economicsPlans || []).map(plan => [plan.id, plan])).values()];
  return { student, plans };
}

const cases = [];
for (const profile of data.students) {
  const { student, plans } = await generate(profile);
  for (const plan of plans) {
    cases.push({ key: `${profile.id}:${plan.id}`, profile, student, plan, horizon: expectedHorizon(profile, plan.id) });
  }
}
const audit = (item, student = item.student, plan = item.plan) => auditDisplayedPlan(student, plan, { ...item.plan.planningContext, ...item.horizon });
const reviewCodes = result => result.reviewItems.filter(entry => entry.code !== "RULE_FAMILY_NOT_CHECKED").map(entry => entry.code);
const fullyChecked = cases.filter(item => !PARTLY_UNCHECKED.includes(item.key));

test("the panel produces exactly the expected plans", () => {
  assert.deepEqual(cases.map(item => item.key), EXPECTED_PLANS);
});

test("the planner's graduation horizon matches the one worked out from the student's answers", () => {
  const mismatches = cases.flatMap(item => Object.entries(item.horizon)
    .filter(([field, value]) => item.plan.planningContext[field] !== value)
    .map(([field, value]) => `${item.key} ${field}: planner ${item.plan.planningContext[field]}, expected ${value}`));
  assert.deepEqual(mismatches, []);
});

test("the Oracle finds no rule violation in any plan shown to a panel student", t => {
  const violations = [];
  const reviews = {};
  const unchecked = [];
  for (const item of cases) {
    const result = audit(item);
    for (const violation of result.violations) violations.push(`${item.key}: ${violation.code} (${violation.ruleId}) at ${violation.objectPath}`);
    const codes = reviewCodes(result);
    if (codes.length) reviews[item.key] = codes;
    if (result.uncheckedRuleFamilies.length) unchecked.push(item.key);
  }
  t.diagnostic(`graded ${cases.length} plans for ${new Set(cases.map(item => item.profile.id)).size} students; ${data.students.length - new Set(cases.map(item => item.profile.id)).size} students have no plan`);
  for (const [key, codes] of Object.entries(reviews)) t.diagnostic(`open policy question on ${key}: ${codes.join(", ")}`);
  for (const key of unchecked) t.diagnostic(`partly checked (schedule, term load and graduation timing skipped): ${key}`);
  assert.deepEqual(violations, []);
  assert.deepEqual(reviews, EXPECTED_REVIEWS);
  assert.deepEqual(unchecked, PARTLY_UNCHECKED);
});

// Planted mistakes: each is put into every real panel plan it fits, and the Oracle must report the
// intended rule every time. This shows the check can fail, and fail for the right reason.
const planned = term => term.courses.filter(course => !course.fixedInProgress);
const isMay = term => /^(spring|may)-/.test(term.slotId);
const placeIn = (term, course) => term.courses.push({ ...course, term: term.term, academicYear: term.academicYear, termKey: term.termKey });
const PLANTED = {
  "a required course removed (ECO 461)": (student, plan) => {
    const term = plan.terms.find(item => planned(item).some(course => course.course === "ECO 461"));
    if (!term) return null;
    term.courses = term.courses.filter(course => course.course !== "ECO 461");
    return { student, plan, rule: "REQ-ECO-461" };
  },
  "a course placed before its prerequisite": (student, plan) => {
    for (const [course, prerequisite] of [["ECO 213", "ECO 113"], ["ECO 214", "ECO 114"], ["ECO 461", "ECO 213"], ["ECO 461", "ECO 214"]]) {
      const before = plan.terms.findIndex(item => planned(item).some(entry => entry.course === prerequisite));
      const after = plan.terms.findIndex(item => planned(item).some(entry => entry.course === course));
      if (before <= 0 || after <= before) continue;
      const moved = planned(plan.terms[after]).find(entry => entry.course === course);
      plan.terms[after].courses = plan.terms[after].courses.filter(entry => entry !== moved);
      placeIn(plan.terms[before - 1], moved);
      return { student, plan, rule: `PREREQ-${course.replace(" ", "-")}` };
    }
    return null;
  },
  "a second course in a May term": (student, plan) => {
    // Move an elective from the term just before the May term, so no prerequisite order changes.
    const index = plan.terms.findIndex(item => isMay(item) && planned(item).length === 1);
    const may = plan.terms[index];
    const source = plan.terms[index - 1];
    const moved = source && planned(source).find(course => /^eco-elective/.test(course.requirementId || ""));
    if (!may || !moved) return null;
    source.courses = source.courses.filter(course => course !== moved);
    placeIn(may, moved);
    return { student, plan, rule: "CAPACITY-MAY" };
  },
  "saved room that pushes a Fall or Winter term over the limit": (student, plan) => {
    const term = plan.terms.find(item => !isMay(item) && planned(item).length > 0);
    if (!term) return null;
    student.reservedCourseUnits = { ...student.reservedCourseUnits, [term.slotId]: 6 };
    return { student, plan, rule: /^fall-/.test(term.slotId) ? "CAPACITY-FALL" : "CAPACITY-WINTER" };
  }
};

for (const [name, plant] of Object.entries(PLANTED)) {
  test(`planted mistake is caught in every panel plan it fits: ${name}`, t => {
    const missed = [];
    let planted = 0;
    for (const item of fullyChecked) {
      const mutated = plant(structuredClone(item.student), structuredClone(item.plan));
      if (!mutated) continue;
      planted += 1;
      const result = audit(item, mutated.student, mutated.plan);
      if (!result.violations.some(entry => entry.ruleId === mutated.rule)) {
        missed.push(`${item.key}: expected ${mutated.rule}, got ${result.violations.map(entry => entry.ruleId).join(", ") || "nothing"}`);
      }
    }
    t.diagnostic(`planted in ${planted} plans`);
    assert.ok(planted >= 10, `planted in only ${planted} plans`);
    assert.deepEqual(missed, []);
  });
}

test("planted mistake is caught in every panel plan: graduation year off by one", () => {
  const missed = cases.filter(item => {
    const wrong = { ...item.horizon, expectedGraduationYear: item.horizon.expectedGraduationYear + 1, remainingYears: item.horizon.remainingYears + 1 };
    const result = auditDisplayedPlan(item.student, item.plan, { ...item.plan.planningContext, ...wrong });
    return !result.violations.some(entry => entry.ruleId === "ORACLE-STRUCTURE-HORIZON");
  }).map(item => item.key);
  assert.deepEqual(missed, []);
});
