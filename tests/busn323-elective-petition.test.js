import test from "node:test";
import assert from "node:assert/strict";
import { POST } from "../app/api/majors/map/route.js";

// Registrar rule (owner, 2026-12-06): with both ECO 321 and BUSN 323, ECO 321 counts as Finance and BUSN 323
// counts as an Economics elective only with a SAC petition. Plans do not count on it; a note offers it.
async function firstPlan(codes) {
  const student = { planCreationDate: "2026-12-05", academicStanding: "junior", courses: codes.map(code => ({ code, status: "completed" })) };
  const response = await POST(new Request("http://x/api/majors/map", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ student }) }));
  return (await response.json()).programs.find(program => program.program?.id === "economics-base").economicsPlans[0];
}

const done = ["ECO 113", "ECO 114", "ECO 213", "ECO 214", "MAT 121", "MAT 217", "ECO 221"];

test("with ECO 321 and BUSN 323 both done, the plan offers the BUSN 323 elective petition without counting on it", async () => {
  const plan = await firstPlan([...done, "ECO 321", "BUSN 323"]);
  const note = plan.planConditions.find(item => item.id === "busn-323-elective-petition");
  assert.equal(note?.message, "ECO 321 counts as your Finance course. BUSN 323 can also count as an Economics elective if the Student Academic Assistance Committee approves a petition. Then you would need one fewer Economics elective. Ask your advisor.");
  assert.ok(!plan.planConditions.some(item => /^You may petition to count BUSN 323/.test(item.message)), "the older petition notice must not show as well");
  assert.equal(plan.majorRequirementsChecklist.rows.find(row => row.id === "finance").course, "ECO 321");
  assert.ok(!plan.majorRequirementsChecklist.rows.some(row => row.id.startsWith("eco-elective") && row.course === "BUSN 323"));
});

test("with only BUSN 323 done, there is no petition note (BUSN 323 is the Finance course)", async () => {
  const plan = await firstPlan([...done, "BUSN 323"]);
  assert.ok(!plan.planConditions.some(item => item.id === "busn-323-elective-petition"));
});
