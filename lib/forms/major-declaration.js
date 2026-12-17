// Fills the Registrar's Major Declaration Form (public/forms/registrar-major-declaration-form.pdf) from one plan.
// Owner decisions Dec 16, 2026: the student saves this file from EconPlanner, adds name, ID number and advisor,
// and submits it online. Nothing is stored. A slot with no course chosen yet is listed by slot name and term.
// The instructor is filled only where the published schedule names one.
import { PDFDocument, StandardFonts } from "pdf-lib";

const STATUS_TERM = { completed: "Completed", ap_credit: "AP credit", transfer_credit: "Transfer credit" };
// The form's own field names. Only major lines 1 to 10 are used (the ten major courses besides ECO 461); these names do not
// hold for lines 14 and up. Major line 15 is the printed "Culminating Experience" line and has no title field.
const MAJOR_ROW = n => ({ id: `CourseID ${n}`, title: `Title ${n}`, kind: `Elective ${n}`, credit: `${n}`, term: `${n}_2`, instructor: `Instructor ${n}` });
const CULMINATING_ROW = { id: "CourseID 15", kind: "Elective 15", credit: "15", term: "15_2", instructor: "Instructor 15" };
const COGNATE_ROW = { id: "Course IDRow1", title: "Course Title 1", kind: "or Electiv e 1", credit: "Credit 1", term: "Term 1", instructor: "InstructorRow1" };
const BACHELOR_OF_ARTS = "Check Box8";

export function declarationRows({ plan = {}, requirements = [], titleOf = code => code } = {}) {
  const planned = (plan.terms || []).flatMap(term => term.courses || []);
  const rows = (plan.majorRequirementsChecklist?.rows || []).map(row => {
    const elective = /^eco-elective-\d+$/.test(row.id);
    const open = elective && (!row.course || row.course.startsWith("ECO elective"));
    const course = row.status === "planned" ? planned.find(item => item.requirementId === row.id) : null;
    return {
      slot: row.id,
      id: open ? "" : row.course || row.alternatives.join(" / "),
      title: open ? "Economics elective" : row.course ? course?.title || titleOf(row.course) : "",
      kind: elective ? "Elective" : "Required",
      credit: String(requirements.find(item => item.id === row.id)?.units ?? ""),
      // "Taking now" is not a term the Registrar can file, so that line is left for the student to type.
      term: row.term === "Taking now" ? "" : row.term || STATUS_TERM[row.status] || "",
      instructor: course?.instructor || ""
    };
  });
  return {
    major: rows.filter(row => !["eco-461", "cognate"].includes(row.slot)),
    culminating: rows.find(row => row.slot === "eco-461"),
    cognate: rows.find(row => row.slot === "cognate")
  };
}

export async function majorDeclarationPdf({ formBytes, plan, requirements, titleOf }) {
  const { major, culminating, cognate } = declarationRows({ plan, requirements, titleOf });
  const pdf = await PDFDocument.load(formBytes);
  const form = pdf.getForm();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const write = (fields, row) => {
    for (const [key, name] of Object.entries(fields)) {
      if (!row?.[key]) continue;
      const field = form.getTextField(name);
      // 9 point, or smaller when the text is wider than its line (the form's own size clips "Winter 2029").
      const room = field.acroField.getWidgets()[0].getRectangle().width - 4;
      field.setFontSize(Math.min(9, 9 * room / font.widthOfTextAtSize(row[key], 9)));
      field.setText(row[key]);
    }
  };
  pdf.setTitle("Major Declaration Form"); // the Registrar's file carries the title "Major Declaration Form.xlsx"
  form.getTextField("Major").setText("Economics");
  form.getCheckBox(BACHELOR_OF_ARTS).check();
  major.forEach((row, index) => write(MAJOR_ROW(index + 1), row));
  write(CULMINATING_ROW, culminating);
  write(COGNATE_ROW, cognate);
  return pdf.save();
}
