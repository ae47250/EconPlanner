import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PDFDocument } from "pdf-lib";
import { POST } from "../app/api/majors/map/route.js";
import { declarationRows, majorDeclarationPdf } from "../lib/forms/major-declaration.js";

const formBytes = await readFile(new URL("../public/forms/registrar-major-declaration-form.pdf", import.meta.url));
const catalog = JSON.parse(await readFile(new URL("../data/normalized/economics/courses.json", import.meta.url), "utf8")).courses;
const schedule = JSON.parse(await readFile(new URL("../data/normalized/economics/schedule-2026-2027.json", import.meta.url), "utf8"));
const titleOf = code => catalog.find(course => course.code === code)?.title || code;
// Fictional student. No name or ID number is ever passed in.
const student = { planCreationDate: "2026-12-16", academicStanding: "sophomore", courses: [
  { code: "ECO 113", status: "completed" }, { code: "ECO 114", status: "completed" }, { code: "MAT 121", status: "in_progress" }] };
const response = await POST(new Request("http://localhost/api/majors/map", { method: "POST",
  headers: { "content-type": "application/json" }, body: JSON.stringify({ student }) }));
const economics = (await response.json()).programs.find(item => item.economicsPlans);
const plan = economics.economicsPlans[0];
const fill = (overrides = {}) => majorDeclarationPdf({ formBytes, plan, requirements: economics.requirements, titleOf, ...overrides });
const text = (form, name) => form.getTextField(name).getText() || "";
const majorRow = (form, n) => [`CourseID ${n}`, `Title ${n}`, `Elective ${n}`, `${n}`, `${n}_2`, `Instructor ${n}`].map(name => text(form, name));

test("rows follow the 2026-27 catalogue: required courses, then electives, then the culminating experience and the cognate", () => {
  // Catalogue 2026-27, PDF page 89: "113 and 114 ...; 213; 214; 257 or MAT 217 or PSY 217; 321 or BUSN 323; 461 (culminating
  // experience); any four others ... Cognate courses: MAT 113 or MAT 121. Total of 11 major courses, plus 1 cognate = 12."
  const rows = declarationRows({ plan, requirements: economics.requirements, titleOf });
  assert.deepEqual(rows.major.map(row => row.slot), ["eco-113", "eco-114", "eco-213", "eco-214", "statistics", "finance",
    "eco-elective-1", "eco-elective-2", "eco-elective-3", "eco-elective-4"]);
  assert.deepEqual(rows.major.map(row => row.kind), [...Array(6).fill("Required"), ...Array(4).fill("Elective")]);
  assert.equal(rows.culminating.id, "ECO 461");
  assert.equal(rows.cognate.id, "MAT 121");
  assert.equal(rows.major.length + 1, 11);
});

test("the saved form carries the plan's courses on the Registrar's own lines", async () => {
  const saved = await PDFDocument.load(await fill()), form = saved.getForm();
  assert.equal(saved.getTitle(), "Major Declaration Form");
  assert.equal(text(form, "Major"), "Economics");
  assert.equal(form.getCheckBox("Check Box8").isChecked(), true, "Bachelor of Arts");
  assert.deepEqual(majorRow(form, 1), ["ECO 113", "Principles of Microeconomics", "Required", "1", "Completed", ""]);
  // Named by the 2026-27 schedule, so the instructor is filled.
  assert.deepEqual(majorRow(form, 4), ["ECO 214", "Intermediate Macroeconomics", "Required", "1", "Winter 2027", "Eiriksson, Agust"]);
  // Planned for a year with no published schedule: no instructor.
  assert.deepEqual(majorRow(form, 3), ["ECO 213", "Intermediate Microeconomics", "Required", "1", "Fall 2027", ""]);
  // Owner decision: a slot with no course chosen is listed by slot name and term.
  assert.deepEqual(majorRow(form, 7), ["", "Economics elective", "Elective", "1", "Fall 2027", ""]);
  assert.deepEqual(majorRow(form, 11), ["", "", "", "", "", ""]);
  assert.deepEqual(["CourseID 15", "Elective 15", "15", "15_2", "Instructor 15"].map(name => text(form, name)),
    ["ECO 461", "Required", "1", "Winter 2029", ""]);
  // The plan says "Taking now", which is not a term: the student types it.
  assert.deepEqual(["Course IDRow1", "Course Title 1", "or Electiv e 1", "Credit 1", "Term 1"].map(name => text(form, name)),
    ["MAT 121", "Calculus I", "Required", "1", ""]);
});

test("the student's own boxes stay empty and every box stays typeable", async () => {
  const blank = (await PDFDocument.load(formBytes)).getForm();
  const form = (await PDFDocument.load(await fill())).getForm();
  assert.equal(form.getFields().length, blank.getFields().length);
  for (const name of ["Name", "ID", "Advisor", "Date", "Date_2", "Date_3"]) assert.equal(text(form, name), "");
  for (const name of ["Check Box3", "Check Box4", "Check Box5", "Check Box6", "Check Box7", "Check Box9"]) {
    assert.equal(form.getCheckBox(name).isChecked(), false);
  }
  assert.equal(form.getTextField("Name").isReadOnly(), false);
});

test("text wider than its line is made smaller, never cut off", async () => {
  const rows = [{ id: "eco-elective-1", status: "planned", term: "Spring/May 2027", course: "ECO 222", alternatives: [] }];
  const courses = [{ requirementId: "eco-elective-1", title: "Quantitative Methods for Business/Economics and More" }];
  const pdf = await PDFDocument.load(await fill({ plan: { terms: [{ courses }], majorRequirementsChecklist: { rows } } }));
  const font = await pdf.embedFont("Helvetica");
  for (const name of ["Title 1", "1_2", "CourseID 1"]) {
    const field = pdf.getForm().getTextField(name);
    const size = Number(field.acroField.getDefaultAppearance().match(/([\d.]+) Tf/)[1]);
    assert.ok(size <= 9, `${name} is ${size} point`);
    assert.ok(font.widthOfTextAtSize(field.getText(), size) <= field.acroField.getWidgets()[0].getRectangle().width - 3.9, `${name} is cut off`);
  }
});

test("every catalogue title and every scheduled instructor can be written on the form", async () => {
  const instructors = [...new Set(JSON.stringify(schedule).match(/"instructor":"[^"]+"/g).map(item => JSON.parse(`{${item}}`).instructor))];
  assert.ok(instructors.length > 5);
  const names = [...catalog.map(course => ({ code: course.code, title: course.title })), ...instructors.map(instructor => ({ instructor }))];
  for (let start = 0; start < names.length; start += 4) {
    const rows = names.slice(start, start + 4).map((item, index) => ({ id: `eco-elective-${index + 1}`, status: "planned", term: "Fall 2027",
      course: item.code || "ECO 333", alternatives: [] }));
    const courses = names.slice(start, start + 4).map((item, index) => ({ requirementId: `eco-elective-${index + 1}`,
      title: item.title || "Title", instructor: item.instructor }));
    await assert.doesNotReject(fill({ plan: { terms: [{ courses }], majorRequirementsChecklist: { rows } } }),
      `could not write ${JSON.stringify(names.slice(start, start + 4))}`);
  }
});
