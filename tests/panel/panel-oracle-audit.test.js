import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { POST } from "../../app/api/majors/map/route.js";
import { prepareProfile } from "../../scripts/panel/profile.mjs";
import { runtimePolicyBundle } from "../../lib/policy/compat-normalized.js";
import { auditDisplayedPlan, oracleClassification } from "../helpers/oracle-plan-audit.js";

// Every plan the app generates for the 50 fictional panel students is graded by the independent Oracle.
// The panel reads the words; this test checks the rules.
const data = JSON.parse(await readFile(new URL("./students.json", import.meta.url), "utf8"));
const bundle = runtimePolicyBundle();

// Reviewed by the owner's policy record as open questions, not defects (same list the 51-profile matrix uses).
const POLICY_REVIEW_CODES = new Set(["REVIEW-ADVANCED-COURSE-PREREQUISITE-CLOSURE", "SCHEDULE_SECTION_FULL_REVIEW"]);
// While REVIEW-ADVANCED-COURSE-PREREQUISITE-CLOSURE is open, the Oracle skips these three rule families for that plan.
const PARTLY_UNCHECKED = new Map([["16:balanced", 3], ["17:balanced", 3], ["32:balanced", 3]]);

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

const generated = new Map();
for (const profile of data.students) generated.set(profile.id, await generate(profile));

test("the Oracle finds no rule violation in any plan shown to a panel student", () => {
  const audited = [];
  const problems = [];
  const unchecked = new Map();
  for (const profile of data.students) {
    const { student, plans } = generated.get(profile.id);
    for (const plan of plans) {
      const audit = auditDisplayedPlan(student, plan);
      audited.push(`${profile.id}:${plan.id}`);
      const reviews = audit.reviewItems.filter(item => item.code !== "RULE_FAMILY_NOT_CHECKED").map(item => item.code);
      const detail = `student ${profile.id} ${plan.id}: ${oracleClassification(audit)}`;
      for (const violation of audit.violations) problems.push(`${detail}: ${violation.code} at ${violation.objectPath}`);
      for (const code of reviews) if (!POLICY_REVIEW_CODES.has(code)) problems.push(`${detail}: unexpected review ${code}`);
      if (audit.uncheckedRuleFamilies.length) unchecked.set(`${profile.id}:${plan.id}`, audit.uncheckedRuleFamilies.length);
    }
  }
  assert.deepEqual(problems, []);
  assert.ok(audited.length >= 40, `only ${audited.length} plans were audited; the panel should produce at least 40`);
  assert.deepEqual([...unchecked].sort(), [...PARTLY_UNCHECKED].sort(), "plans the Oracle could not fully check changed");
});

test("the audit can fail: a plan missing a required course is flagged", () => {
  const { student, plans } = generated.get("01");
  const plan = plans.find(item => item.id === "balanced");
  const baseline = auditDisplayedPlan(student, plan);
  assert.equal(baseline.violations.length, 0);
  const broken = structuredClone(plan);
  let removed = 0;
  for (const term of broken.terms) {
    const before = term.courses.length;
    term.courses = term.courses.filter(course => course.course !== "ECO 461");
    removed += before - term.courses.length;
  }
  assert.ok(removed >= 1, "ECO 461 was not in the plan");
  const audit = auditDisplayedPlan(student, broken);
  assert.ok(audit.violations.some(item => item.ruleId === "REQ-ECO-461"), JSON.stringify(audit.violations.map(item => item.ruleId)));
});
