import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runtimePolicyBundle } from "../../lib/policy/compat-normalized.js";
import { SWEEP_COURSE_SETS, oracleProblems, planFor, startYearOf } from "../helpers/generated-students.js";

// A student who did what the planner said must never be told it cannot work. Idea taken from the
// owner's HCplanner sweep (tests/sweep.py, group E). Each generated student gets plans; for every plan
// the student takes exactly the courses it puts in the first school year, comes back on the same date a
// year later one standing higher, and plans again. The second answer must contain a plan, and the
// Oracle must find no rule violation in it.
// On a mid-Fall date the student is taking that Fall's planned courses, so they are marked Taking now.
// A plan shows "ECO elective" for an elective in a year with no published schedule; the student takes a
// real elective there, the first from the list below not already in the plan or the history (any ECO course
// counts as an elective; its prerequisites are not checked here).
// Covered: standard pace, Aug 25 and Nov 22 starts, one year followed. Not covered: other paces, Winter or May
// starts, following through to graduation.
const data = JSON.parse(await readFile(new URL("./students.json", import.meta.url), "utf8"));
const bundle = runtimePolicyBundle();
const NEXT_STANDING = { freshman: "sophomore", sophomore: "junior", junior: "senior" };
const DATES = [["2026-08-25", "2027-08-25"], ["2026-11-22", "2027-11-22"]];
const ELECTIVES = ["ECO 221", "ECO 222", "ECO 223", "ECO 333", "ECO 335", "ECO 337", "ECO 357", "ECO 331", "ECO 315", "ECO 316"];
const termYear = term => Number((String(term.term).match(/20\d\d/) || [0])[0]);
const isFall = term => /^Fall/.test(String(term.term));

const followed = [];
for (const [firstDate, nextDate] of DATES) for (const standing of Object.keys(NEXT_STANDING)) for (const courses of SWEEP_COURSE_SETS) {
  const first = await planFor({ id: "follow-a", standing, planDate: firstDate, courses }, data, bundle, `${standing} ${firstDate} [${courses.join(", ") || "none"}]`);
  for (const plan of first.plans) {
    const year = startYearOf(firstDate);
    const used = new Set([...courses, ...plan.terms.flatMap(term => term.courses.map(course => course.course))]);
    const real = code => {
      if (!/elective/i.test(code)) return code;
      const pick = ELECTIVES.find(candidate => !used.has(candidate));
      used.add(pick);
      return pick;
    };
    const taken = [...courses];
    const now = [];
    for (const term of plan.terms) {
      const inFirstYear = isFall(term) ? termYear(term) === year : termYear(term) === year + 1;
      const nextFallNow = nextDate.slice(5, 7) === "11" && isFall(term) && termYear(term) === year + 1;
      for (const course of term.courses) {
        if (inFirstYear) taken.push(real(course.course));
        else if (nextFallNow) now.push(real(course.course));
      }
    }
    const profile = {
      id: "follow-b", standing: NEXT_STANDING[standing], planDate: nextDate, courses: [...new Set([...taken, ...now])], now
    };
    followed.push(await planFor(profile, data, bundle, `${first.tag} followed ${plan.id} -> ${profile.standing} ${nextDate}`));
  }
}

test("a student who followed a plan for a year still gets a plan", t => {
  t.diagnostic(`${followed.length} plans followed for a year`);
  assert.ok(followed.length >= 40, `only ${followed.length} plans followed`);
  const problems = followed.filter(item => item.status !== 200 || !item.plans.length)
    .map(item => `${item.tag}: took [${item.profile.courses.join(", ")}] -> ${item.status === 200 ? `no plan ${item.planResult?.reason}` : `status ${item.status}`}`);
  assert.deepEqual(problems, []);
});

test("the Oracle finds no rule violation in the plan the student gets a year later", t => {
  const { problems, graded } = oracleProblems(followed.filter(item => item.plans.length));
  t.diagnostic(`graded ${graded} plans`);
  assert.deepEqual(problems, []);
});
