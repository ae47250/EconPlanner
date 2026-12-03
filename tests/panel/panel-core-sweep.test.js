import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { POST } from "../../app/api/majors/map/route.js";
import { prepareProfile } from "../../scripts/panel/profile.mjs";
import { runtimePolicyBundle } from "../../lib/policy/compat-normalized.js";
import { noPlanPresentation, noPlanStatusLabel } from "../../lib/planning/no-plan-presentation.js";
import { auditDisplayedPlan } from "../helpers/oracle-plan-audit.js";
import { NO_PLAN_LABELS, POLICY_REVIEW_CODES, YEARS_LEFT, checkRecordedOutcomes, noPlanCauseLines, noPlanScreenText, advisorMentions, customYearOutOfRange, expectedHorizon, repeatedPhrases, startYearOf } from "../helpers/generated-students.js";

// Every combination of the four answers that interact most (standing, plan date, graduation pace,
// courses done): 4 x 4 x 4 x 6 = 384 generated students, each checked automatically. All-pairs testing
// (panel-pairwise.test.js) covers the other answers; NIST finds most failures involve one or two answers
// but some need three or more, so the core four are tried in full.
const data = JSON.parse(await readFile(new URL("./students.json", import.meta.url), "utf8"));
const bundle = runtimePolicyBundle();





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
    if (customYearOutOfRange(item.profile)) {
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
    const causes = noPlanCauseLines(result, view);
    const advisor = advisorMentions(noPlanScreenText(result, view));
    if (advisor > 1) problems.push(`${item.tag}: says advisor ${advisor} times: ${noPlanScreenText(result, view)}`);
    if (causes.length > 1) problems.push(`${item.tag}: ${causes.length} causes: ${causes.join(" | ")}`);
    if (repeats.length) problems.push(`${item.tag}: repeated "${repeats[0]}"`);
    if (/\b0 terms?\b/.test(text)) problems.push(`${item.tag}: says 0 terms: ${text}`);
  }
  t.diagnostic(`${screens} no-plan screens`);
  assert.deepEqual(problems, []);
});

test("every generated student's outcome matches the recorded outcome", async () => {
  await checkRecordedOutcomes(new URL("./generated-outcomes-core.json", import.meta.url), results);
});
