import { normalizeStudentCourses } from "../requirements/normalize.js";
import { displayMessage } from "./student-language.js";

export function economicsCourseLabel(course = {}) {
  const code = course.course || course.code || "";
  return code === "ECO elective" && course.minimumLevel >= 200 ? "Economics elective (200 level or higher)" : code;
}

function timeLabel(value) {
  const match = String(value || "").match(/^(\d{2}):(\d{2})$/);
  if (!match) return null;
  const hour = Number(match[1]);
  return { clock: `${hour % 12 || 12}:${match[2]}`, period: hour >= 12 ? "p.m." : "a.m." };
}

function sectionLabel(section, showSection = true) {
  const letter = section.sectionId.split("-").at(-1);
  const weekdays = { MON: "Mon", TUE: "Tue", WED: "Wed", THU: "Thu", FRI: "Fri", SAT: "Sat", SUN: "Sun" };
  const meeting = section.meeting || {};
  const start = timeLabel(meeting.startTime);
  const end = timeLabel(meeting.endTime);
  const days = (meeting.days || []).map(day => weekdays[day] || day).join("/");
  let time = "meeting time unavailable";
  if (start && end) {
    const startClock = start.period === end.period ? start.clock : `${start.clock} ${start.period}`;
    time = `${startClock}–${end.clock} ${end.period}`;
  }
  return `${showSection ? `Section ${letter}: ` : ""}${days ? `${days}, ` : ""}${time}`;
}

function dateLabel(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ""))) return value;
  return new Date(`${value}T12:00:00Z`).toLocaleDateString("en-US", {
    timeZone: "UTC", year: "numeric", month: "long", day: "numeric"
  });
}

// Informational projection only. No planner or validator consumes history here.
export function buildEconomicsPlanNotes({ plan, student = {}, mapping, policyBundle, courseCatalog = [] }) {
  const advice = policyBundle.planningAdvice;
  if (!advice || !plan) return [];
  const notes = [];
  const degree = plan.degreeRequirementInformation;
  if (degree?.items?.length) notes.push({ id: "ccr-ace", title: "Hanover Core",
    description: "",
    items: degree.items.map(item => ({ code: item.code, text: item.detail })) });
  // The confirmed Hanover Core record covers 2023–24 through 2026–27.

  const used = new Set(normalizeStudentCourses(student.courses)
    .filter(course => ["completed", "transfer", "in_progress"].includes(course.status)).map(course => course.code));
  const remainingIds = new Set((mapping?.projectedAfterInProgress?.optimistic?.unresolved
    || mapping?.optimistic?.unresolved || []).map(item => item.requirementId));
  const history = [];
  if (["ECO 213", "ECO 214"].every(code => !used.has(code))
    && (["eco-213", "eco-214"].some(id => remainingIds.has(id))
      || (plan.terms || []).some(term => term.courses.some(course => ["ECO 213", "ECO 214"].includes(course.course))))) {
    history.push({ text: displayMessage(policyBundle.messages, "history.intermediateOrder") });
  }
  if (history.length) notes.push({ id: "history", title: "Past Economics course offerings", items: history });
  const observations = advice.observations.filter(row => advice.display.completedAcademicYears.includes(row.academicYear));

  const date = student.planCreationDate || plan.planningContext?.planCreationDate;
  const titleByCode = new Map(courseCatalog.map(course => [course.code, course.title]));
  const plannedByTerm = new Map((plan.terms || []).map(term => [term.term, term.courses || []]));
  const upcoming = Object.entries(policyBundle.indexes.offeringByTerm).filter(([_id, term]) => {
    if (!date || term.canonicalTerm === "SUMMER") return false;
    const lastDate = term.sections.map(section => section.meeting?.endDate).filter(Boolean).sort().at(-1);
    const earliestDate = term.sections.map(section => section.meeting?.startDate).filter(Boolean).sort()[0];
    return lastDate && lastDate >= date && (!earliestDate || earliestDate > date);
  }).sort(([left], [right]) => {
    const ordinal = id => Number(id.slice(0, 4)) * 10 + ({ WINTER: 1, MAY: 2, FALL: 3 }[id.split("-")[1]] || 4);
    return ordinal(left) - ordinal(right);
  }).map(([id, term]) => {
    const courses = new Map();
    const termLabel = `${term.canonicalTerm === "MAY" ? "May" : term.canonicalTerm === "WINTER" ? "Winter" : "Fall"} ${id.slice(0, 4)}`;
    const planned = plannedByTerm.get(termLabel) || [];
    const plannedCodes = new Set(planned.map(course => course.course || course.code));
    const electiveStillToPick = planned.some(course => (course.course || course.code) === "ECO elective");
    // Show only the sections the student is planning to take. A term with an elective still to pick keeps every Economics course.
    for (const section of term.sections.filter(section => plannedCodes.has(section.course) || (electiveStillToPick && section.course.startsWith("ECO ")))) {
      courses.set(section.course, [...(courses.get(section.course) || []), section]);
    }
    return { label: termLabel,
      lines: [...courses.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([code, sections]) =>
        `${code}${titleByCode.get(code) ? ` · ${titleByCode.get(code)}` : ""} — ${sections.map(section => sectionLabel(section, sections.length > 1)).join("; ")}`) };
  }).filter(item => item.lines.length);
  if (upcoming.length) notes.push({ id: "upcoming", title: `Published schedules as of the plan date (${dateLabel(date)})`, items: upcoming });
  const future = (plan.terms || []).some(term => term.publicationStatus === "PLANNING_PROJECTION");
  if (future) {
    const items = [{ text: displayMessage(policyBundle.messages, "plan.futureYears") }];
    const financeAssignment = (plan.validation?.requirementAllocation?.assignments || [])
      .find(item => item.slotId === "finance");
    const financeCourse = financeAssignment?.code || financeAssignment?.course;
    const financeTerm = (plan.terms || []).find(term => (term.courses || []).some(course =>
      (course.course || course.code) === financeCourse && (course.requirementId === "finance" || financeAssignment)));
    const financeIsProjected = financeTerm?.publicationStatus === "PLANNING_PROJECTION";
    if (financeIsProjected && financeCourse === "BUSN 323") {
      items.push({ text: `This plan places BUSN 323 in ${financeTerm.term}. Its future offering is not confirmed.` });
    } else if (financeIsProjected && financeCourse === "ECO 321") {
      items.push({ text: `This plan places ECO 321 in ${financeTerm.term}. Future adjunct staffing is not confirmed.` });
    } else if (remainingIds.has("finance") && !financeAssignment) {
      items.push({ text: advice.display.finance });
    }
    if ((plan.terms || []).some(term => term.publicationStatus === "PLANNING_PROJECTION"
      && (term.courses || []).some(course => course.course === "ECO 257" && course.source === "projected-offering"))) {
      const last = observations.filter(row => row.course === "ECO 257")
        .sort((left, right) => left.academicYear.localeCompare(right.academicYear)).at(-1);
      const lastTerm = last?.term === "WINTER" ? `Winter ${last.academicYear.slice(-4)}` : null;
      items.push({ text: `${lastTerm ? `ECO 257 was last offered in ${lastTerm}. ` : ""}Its future offering is not confirmed.` });
    }
    notes.push({ id: "future", title: "Future years", items });
  }
  return notes;
}

// Shared factual offering information for cards, edit explanations and reports.
// Historical scheduling is neither a prediction nor an eligibility restriction.
// The screen and the PDF both print this label, so they cannot describe a course differently
// (owner decision 2026-11-27, policy/provenance/owner-shared-offering-label-2026-11-27.md).
export function courseOfferingInformation(course, policyBundle) {
  const code = course.course || course.code;
  // A course the student is taking now needs no offering history.
  if (!code || course.fixedInProgress) return null;
  // Electives are covered by the "Future years" note; courses already on the published schedule need no history line.
  if (code === "ECO elective" || course.source === "verified-offering") return null;
  const advice = policyBundle?.planningAdvice;
  const observations = (advice?.observations || []).filter(row => row.course === code
    && (advice.display?.completedAcademicYears || []).includes(row.academicYear));
  if (!observations.length) return null;
  const names = { FALL: "Fall", WINTER: "Winter", MAY: "May", SUMMER: "Summer" };
  const terms = [...new Set(observations.map(row => names[row.term] || row.term))]
    .sort((left, right) => ["Fall", "Winter", "May", "Summer"].indexOf(left) - ["Fall", "Winter", "May", "Summer"].indexOf(right));
  const years = [...new Set(observations.map(row => row.academicYear))].sort();
  return { label: code === "ECO 461" ? "Offered only in Winter." : `Previously offered in ${terms.length === 2 ? terms.join(" and ") : terms.join(", ")}.`,
    detail: `Scheduled in ${years.join(", ")}. Past schedules do not confirm a future offering.`,
    sourceRefs: advice.sourceRefs || [], observations };
}
