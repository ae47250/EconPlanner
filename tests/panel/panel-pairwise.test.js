import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { POST } from "../../app/api/majors/map/route.js";
import { prepareProfile } from "../../scripts/panel/profile.mjs";
import { runtimePolicyBundle } from "../../lib/policy/compat-normalized.js";
import { noPlanPresentation, noPlanStatusLabel } from "../../lib/planning/no-plan-presentation.js";
import { auditDisplayedPlan } from "../helpers/oracle-plan-audit.js";
import { NO_PLAN_LABELS, POLICY_REVIEW_CODES, YEARS_LEFT, checkRecordedOutcomes, noPlanCauseLines, noPlanScreenText, advisorMentions, customYearOutOfRange, expectedHorizon, repeatedPhrases, startYearOf } from "../helpers/generated-students.js";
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

// No known Oracle-versus-planner disagreements. Any new one fails the test.
const KNOWN_DISAGREEMENTS = new Map();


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
  results.push({ index, tag: JSON.stringify(row), row, profile, student, status: response.status, body, plans: program.economicsPlans || [], planResult: program.economicsPlanResult });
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
    if (customYearOutOfRange(item.profile)) {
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
    const causes = noPlanCauseLines(result, view);
    const advisor = advisorMentions(noPlanScreenText(result, view));
    if (advisor > 1) problems.push(`${item.index}: says advisor ${advisor} times: ${noPlanScreenText(result, view)}`);
    if (causes.length > 1) problems.push(`${item.tag}: ${causes.length} causes: ${causes.join(" | ")}`);
    if (repeats.length) problems.push(`${item.index}: repeated "${repeats[0]}" in: ${text}`);
  }
  assert.deepEqual(problems, []);
});

test("every generated student's outcome matches the recorded outcome", async () => {
  await checkRecordedOutcomes(new URL("./generated-outcomes-pairwise.json", import.meta.url), results);
});

// Planted mistakes: a Taking now course moved to a later term, or copied into one, keeps the planner's
// "already taking it" flag. The exemption covers only the current term, so the Oracle must report it.
test("planted mistake is caught: a Taking now course moved or copied out of the current term", t => {
  const missed = [];
  let planted = 0;
  for (const item of results) for (const plan of item.plans) {
    const fixed = plan.terms[0]?.courses.find(course => course.fixedInProgress);
    const later = plan.terms.findIndex((term, index) => index > 0 && !/^(spring|may)-/.test(term.slotId || ""));
    if (!fixed || later < 0) continue;
    const horizon = expectedHorizon(item.profile, plan.id);
    for (const mode of ["moved", "copied"]) {
      const broken = structuredClone(plan);
      if (mode === "moved") broken.terms[0].courses = broken.terms[0].courses.filter(course => course.course !== fixed.course);
      broken.terms[later].courses.push({ ...structuredClone(fixed), term: broken.terms[later].term, academicYear: broken.terms[later].academicYear, termKey: broken.terms[later].termKey });
      planted += 1;
      const audit = auditDisplayedPlan(item.student, broken, horizon);
      if (!audit.violations.length) missed.push(`${item.index}:${plan.id} ${fixed.course} ${mode}`);
    }
  }
  t.diagnostic(`planted in ${planted} plans`);
  assert.ok(planted >= 4, `planted in only ${planted} plans`);
  assert.deepEqual(missed, []);
});
