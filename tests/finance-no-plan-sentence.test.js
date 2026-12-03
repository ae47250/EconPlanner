import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runtimePolicyBundle } from "../lib/policy/compat-normalized.js";
import { noPlanPresentation } from "../lib/planning/no-plan-presentation.js";
import { noPlanScreenText, planFor } from "./helpers/generated-students.js";

// Owner decision 2026-12-03: a no-plan screen names Finance only when it is proven that no term left
// before graduation offers a Finance course. Before, a vague Finance sentence showed whenever Finance
// was not done, even when an ordinary elective was just as much the problem.
const data = JSON.parse(await readFile(new URL("./panel/students.json", import.meta.url), "utf8"));
const bundle = runtimePolicyBundle();
const ALL_BUT_FINANCE = ["ECO 113", "ECO 114", "ECO 213", "ECO 214", "MAT 121", "MAT 217", "ECO 161", "ECO 221", "ECO 333", "ECO 222", "ECO 461"];
const screen = item => noPlanScreenText(item.planResult, noPlanPresentation(item.planResult.category, item.planResult.reason, item.planResult.evidence, {}));

test("a senior after Winter drop/add with only Finance left is told no term offers a Finance course", async () => {
  const item = await planFor({ id: "f1", standing: "senior", planDate: "2027-01-20", courses: ALL_BUT_FINANCE }, data, bundle, "finance only");
  assert.equal(item.plans.length, 0);
  assert.equal(item.planResult.reason, "EMPTY_DOMAIN");
  assert.match(screen(item), /You still need a Finance course \(ECO 321 or BUSN 323\), but no available term by May 2027 offers one\./);
});

test("Finance is not blamed when an ordinary elective would fix the plan just as well (panel student 34)", async () => {
  const base = { standing: "senior", set: "A", courses: ["ECO 333"] };
  const item = await planFor({ id: "f2", ...base }, data, bundle, "student 34");
  assert.equal(item.plans.length, 0);
  assert.doesNotMatch(screen(item), /Finance/);
  for (const extra of ["ECO 321", "BUSN 323", "ECO 222"]) {
    const fixed = await planFor({ id: "f3", ...base, courses: ["ECO 333", extra] }, data, bundle, extra);
    assert.ok(fixed.plans.length > 0, `${extra} done should give a plan`);
  }
});

test("course counts are singular when one course is left", async () => {
  const item = await planFor({ id: "f4", standing: "senior", planDate: "2027-04-28", courses: ALL_BUT_FINANCE }, data, bundle, "one left");
  assert.match(screen(item), /You have 1 required course left/);
});
