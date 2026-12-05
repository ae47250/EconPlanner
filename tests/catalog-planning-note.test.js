import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { planningRequirementsNote } from "../lib/catalog/planning-requirements-note.js";
import { resolvePlanningContext } from "../lib/planning/horizon.js";
import { POST } from "../app/api/majors/map/route.js";
import { buildEconomicsReportFromStudent } from "../lib/reports/build-economics.js";
import { renderEconomicsHtml } from "../lib/reports/economics-html.js";

const template = await readFile(new URL("../templates/econplannertemplate.html", import.meta.url), "utf8");
const date = "2026-11-21";

test("catalog note follows the derived or entered year for regular, transfer, and custom timelines", () => {
  const expected = [
    ["freshman", null],
    ["sophomore", null],
    ["junior", ["BUSN 323"]],
    ["senior", ["BUSN 323", "PSY 217", "comprehensive evaluation"]]
  ];
  for (const [standing, terms] of expected) {
    const context = resolvePlanningContext({ academicStanding: standing, planCreationDate: date });
    const note = planningRequirementsNote(context);
    if (!terms) assert.equal(note, null);
    else {
      // A course that needs an exception replaces the sentence "This plan uses the current requirements".
      assert.equal(note.heading, "");
      for (const term of terms) assert.ok(note.details.join(" ").includes(term));
    }
  }
  const junior = resolvePlanningContext({ academicStanding: "junior", planCreationDate: date });
  assert.equal(planningRequirementsNote({ ...junior, majorDeclarationCatalogYear: "2025-2026" }), null);
  assert.match(planningRequirementsNote({ ...junior, majorDeclarationCatalogYear: "2023-2024" }).details[0], /BUSN 323 would need an exception\..*PSY 217 would need an exception\. If your plan uses either, ask your advisor/);
  assert.match(planningRequirementsNote({ ...junior, majorDeclarationCatalogYear: "I_DO_NOT_KNOW" }).details[0], /BUSN 323/);
  const custom = resolvePlanningContext({ academicStanding: "junior", customGraduationEnabled: true, customExpectedGraduationYear: "2029", planCreationDate: date });
  assert.match(planningRequirementsNote(custom).details[0], /BUSN 323/);
  const transfer = resolvePlanningContext({ isTransferStudent: true, transferEntryAcademicYear: "2024-2025", transferExpectedGraduationYear: "2028", planCreationDate: date });
  assert.match(planningRequirementsNote(transfer).details[0], /BUSN 323/);
});

test("API plan and PDF explain older catalogs once and omit the box for recent catalogs", async () => {
  for (const [standing, expected] of [
    ["freshman", []], ["sophomore", []], ["junior", ["BUSN 323"]], ["senior", ["BUSN 323", "PSY 217", "comprehensive evaluation"]]
  ]) {
    const student = { academicStanding: standing, planCreationDate: standing === "senior" ? "2026-07-30" : date,
      courses: standing === "senior" ? ["ECO 113", "ECO 114", "MAT 113", "ECO 214", "BUSN 323", "PSY 217"].map(code => ({ code, status: "completed" }))
        : standing === "junior" ? [{ code: "BUSN 323", status: "completed" }]
          : standing === "freshman" ? [{ code: "ECO 113", status: "in_progress" }] : [] };
    const response = await POST(new Request("http://localhost/api/majors/map", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ student })
    }));
    assert.equal(response.status, 200);
    const body = await response.json();
    const plans = body.programs.find(item => item.program?.id === "economics-base").economicsPlans;
    const plan = plans[0];
    const note = planningRequirementsNote(plan.planningContext, plan);
    const report = await buildEconomicsReportFromStudent(student, student.planCreationDate, plan, plans);
    const html = renderEconomicsHtml(report, template);
    if (!expected.length) {
      assert.equal(note, null);
      assert.doesNotMatch(html, /This plan uses the current Economics major requirements/);
      assert.doesNotMatch(html, /Based on your class year, your catalog year is likely/);
      assert.doesNotMatch(html, /Please help the student submit the routine SAC petition/);
    } else {
      assert.ok(note);
      assert.equal(note.heading, "");
      assert.doesNotMatch(html, /This plan uses the current Economics major requirements/);
      assert.equal(html.split(note.details[0]).length - 1, 1);
      const studentSection = html.match(/<section class="year-block plan-conditions"[\s\S]*?<\/section>/)?.[0] || "";
      assert.ok(studentSection.includes("<h3>Check with your advisor</h3>"));
      for (const term of expected) assert.ok(studentSection.includes(term));
      // With petition or evaluation text the sentence stays in the advisor list, with that text, and is not also a plain line.
      const advisorList = studentSection.match(/<h3>Check with your advisor<\/h3><ul>[\s\S]*?<\/ul>/)?.[0] || "";
      assert.ok(advisorList.includes(note.details[0]), "the exception text is in the advisor list");
      assert.ok(!studentSection.includes("data-plan-requirements-note"), "and is not also shown as a plain line");
      assert.doesNotMatch(html, /Please help the student submit the routine SAC petition/);
      assert.match(studentSection, /Student Academic Assistance Committee\./);
      assert.doesNotMatch(studentSection, /Forms are at/);
      if (standing === "senior") assert.match(studentSection, /comprehensive evaluation in Economics\. The current major does not\. Ask your advisor whether you still need to take it\./);
    }
  }
});

test("an entered declaration year overrides the derived year in the plan and PDF", async () => {
  const student = { academicStanding: "sophomore", majorDeclarationCatalogYear: "2023-2024", planCreationDate: date, courses: [] };
  const response = await POST(new Request("http://localhost/api/majors/map", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ student })
  }));
  assert.equal(response.status, 200);
  const body = await response.json();
  const plans = body.programs.find(item => item.program?.id === "economics-base").economicsPlans;
  const note = planningRequirementsNote(plans[0].planningContext, plans[0]);
  assert.match(note.details.join(" "), /comprehensive evaluation in Economics/);
  const report = await buildEconomicsReportFromStudent(student, date, plans[0], plans);
  const html = renderEconomicsHtml(report, template);
  assert.ok(html.includes(note.details[0].replaceAll("'", "&#39;")));
  // The PDF carries the screen's "not official" sentence once.
  assert.equal(html.split("EconPlanner is a planning guide, not an official degree audit.").length - 1, 1);
  // Heading is empty when a counted course needs an exception, otherwise the plain sentence appears once.
  if (note.heading) assert.equal(html.split(note.heading).length - 1, 1);
  else assert.doesNotMatch(html, /This plan uses the current Economics major requirements/);
});

test("older-catalog wording names only the courses the plan actually counts", () => {
  const context = resolvePlanningContext({ academicStanding: "senior", planCreationDate: date });
  const onlyPsychology = { validation: { requirementAllocation: { assignments: [{ slotId: "statistics", code: "PSY 217" }] } } };
  const note = planningRequirementsNote(context, onlyPsychology);
  assert.equal(note.heading, "", "the sentence 'This plan uses the current requirements' is left out when a course needs an exception");
  assert.doesNotMatch(note.details[0], /BUSN 323|\bSAC\b|;/);
  assert.equal(note.details[0], "Your 2023–24 catalog lists only ECO 257 or MAT 217 for the Statistics requirement, so PSY 217 needs an exception. Ask your advisor to help you file a petition with the Student Academic Assistance Committee. This is a routine request.");
  assert.equal(note.details[1], "Your 2023–24 catalog also required a comprehensive evaluation in Economics. The current major does not. Ask your advisor whether you still need to take it.");
});

test("the catalog sentence stands alone, outside the advisor list, unless it carries petition or evaluation text", async () => {
  const student = { academicStanding: "junior", planningPace: "one_year_early", planCreationDate: date,
    courses: ["ECO 113", "ECO 114", "MAT 121", "MAT 217"].map(code => ({ code, status: "completed" })) };
  const response = await POST(new Request("http://localhost/api/majors/map", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ student })
  }));
  const plans = (await response.json()).programs.find(item => item.program?.id === "economics-base").economicsPlans;
  const plan = plans[0];
  const note = planningRequirementsNote(plan.planningContext, plan);
  assert.ok(note && note.details.length === 0, "this student's plan uses no course the older catalog refuses, so the note is only the sentence");
  const html = renderEconomicsHtml(await buildEconomicsReportFromStudent(student, student.planCreationDate, plan, plans), template);
  const section = html.match(/<section class="year-block plan-conditions"[\s\S]*?<\/section>/)?.[0] || "";
  assert.match(section, /<p data-plan-warning data-plan-requirements-note>This plan uses the current Economics major requirements\.<\/p>/);
  const advisorList = section.match(/<h3>Check with your advisor<\/h3><ul>[\s\S]*?<\/ul>/)?.[0] || "";
  assert.ok(!advisorList.includes(note.heading), "the sentence is not listed under Check with your advisor");
  assert.equal(html.split(note.heading).length - 1, 1, "and it appears once");
});

// Owner decision 2026-12-01: the note says what the older catalog lists and why the course needs an exception,
// then how to ask. It does not open with "This plan uses the current requirements", which contradicted it.
test("older-catalog note for Finance and Statistics names what the catalog lists and why an exception is needed", () => {
  const senior = resolvePlanningContext({ academicStanding: "senior", planCreationDate: date });
  const both = { validation: { requirementAllocation: { assignments: [{ slotId: "finance", code: "BUSN 323" }, { slotId: "statistics", code: "PSY 217" }] } } };
  assert.equal(planningRequirementsNote(senior, both).details[0],
    "Your 2023–24 catalog lists only ECO 321 for the Finance requirement, so BUSN 323 needs an exception. "
    + "Your 2023–24 catalog lists only ECO 257 or MAT 217 for the Statistics requirement, so PSY 217 needs an exception. "
    + "Ask your advisor to help you file a petition with the Student Academic Assistance Committee. This is a routine request.");
  const junior = resolvePlanningContext({ academicStanding: "junior", planCreationDate: date });
  const finance = { validation: { requirementAllocation: { assignments: [{ slotId: "finance", code: "BUSN 323" }] } } };
  const note = planningRequirementsNote(junior, finance);
  assert.equal(note.heading, "");
  assert.equal(note.details[0], "Your 2024–25 catalog lists only ECO 321 for the Finance requirement, so BUSN 323 needs an exception. Ask your advisor to help you file a petition with the Student Academic Assistance Committee. This is a routine request.");
  // Before a plan exists, the same facts are phrased as what would happen.
  assert.equal(planningRequirementsNote(junior).details[0],
    "Your 2024–25 catalog lists only ECO 321 for the Finance requirement, so BUSN 323 would need an exception. If your plan uses it, ask your advisor to help you file a petition with the Student Academic Assistance Committee. This is a routine request.");
  // A plan that uses no such course keeps the plain sentence.
  assert.equal(planningRequirementsNote(junior, { validation: { requirementAllocation: { assignments: [] } } }).heading, "This plan uses the current Economics major requirements.");
});
