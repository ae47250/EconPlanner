import { normalizeStudentCourses } from "../requirements/normalize.js";
import { displayMessage, studentTermLabel } from "./student-language.js";
import { electivePlaceholderMinimumLevel } from "../policy/requirement-choices.js";

export function economicsCourseLabel(course = {}) {
  const code = course.course || course.code || "";
  return code === "ECO elective" && course.minimumLevel >= 200 ? "ECO elective (200+)" : code;
}

function timeLabel(value) {
  const match = String(value || "").match(/^(\d{2}):(\d{2})$/);
  if (!match) return null;
  const hour = Number(match[1]);
  return { clock: `${hour % 12 || 12}:${match[2]}`, period: hour >= 12 ? "p.m." : "a.m." };
}

export function sectionLabel(section, showSection = true) {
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

  const date = student.planCreationDate || plan.planningContext?.planCreationDate;
  const titleByCode = new Map(courseCatalog.map(course => [course.code, course.title]));
  // The plan calls the May term "Spring/May 2027"; this list says "May 2027". Match them, or every May course is dropped.
  const plannedByTerm = new Map((plan.terms || []).map(term => [studentTermLabel(term.term), term.courses || []]));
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
  if (upcoming.length) notes.push({ id: "upcoming", title: displayMessage(policyBundle.messages, "plan.upcomingTitle", { date: dateLabel(date) }), items: upcoming });
  const future = (plan.terms || []).some(term => term.publicationStatus === "PLANNING_PROJECTION");
  if (future) {
    const items = [{ text: displayMessage(policyBundle.messages, "plan.futureYears", { mayOnly: mayOnlyElectiveSentence(plan, used, policyBundle) }) }];
    const financeAssignment = (plan.validation?.requirementAllocation?.assignments || [])
      .find(item => item.slotId === "finance");
    if (remainingIds.has("finance") && !financeAssignment) items.push({ text: advice.display.finance });
    notes.push({ id: "future", title: "Courses in future years", items });
  }
  return notes;
}

// Owner decision 2026-12-03: when a plan still has an elective to pick in a year with no published schedule,
// the "Courses in future years" note names the electives that ran only in May in past years and says to keep a May term open
// (for example "ECO 222, ECO 224 and ECO 331 have run only in May in past years. If you want to take one of these
// courses, keep a May term open."). Special topics (any ECO course ending in 60) can run in any term and are
// left out, and so are courses the student has already taken, is taking or has in the plan.
function mayOnlyElectiveSentence(plan, used, policyBundle) {
  const projected = (plan.terms || []).filter(term => term.publicationStatus === "PLANNING_PROJECTION");
  if (!projected.some(term => (term.courses || []).some(course => course.course === "ECO elective"))) return "";
  const planned = new Set((plan.terms || []).flatMap(term => (term.courses || []).map(course => course.course)));
  const advice = policyBundle?.planningAdvice;
  const byCourse = new Map();
  for (const row of advice?.observations || []) {
    if (!(advice.display?.completedAcademicYears || []).includes(row.academicYear)) continue;
    byCourse.set(row.course, [...(byCourse.get(row.course) || []), row.term]);
  }
  // A course on the current published schedule outside May is not May-only any more.
  const publishedOutsideMay = new Set(Object.entries(policyBundle?.indexes?.offeringByTerm || {})
    .filter(([termId]) => !/-MAY$/.test(termId)).flatMap(([, term]) => (term.sections || []).map(section => section.course)));
  const minimumLevel = electivePlaceholderMinimumLevel(policyBundle);
  const courses = [...byCourse.entries()]
    .filter(([code, terms]) => /^ECO \d{3}$/.test(code) && !/^ECO \d60$/.test(code) && Number(code.slice(4)) >= minimumLevel
      && terms.every(term => term === "MAY") && !publishedOutsideMay.has(code) && !used.has(code) && !planned.has(code))
    .map(([code]) => code).sort();
  if (!courses.length) return "";
  const list = courses.length === 1 ? courses[0] : `${courses.slice(0, -1).join(", ")} and ${courses.at(-1)}`;
  return ` ${displayMessage(policyBundle.messages, "plan.mayOnlyElectives", { courses: list, verb: courses.length === 1 ? "has" : "have", which: courses.length === 1 ? "it" : "one of these courses" })}`;
}

// Shared factual offering information for cards, edit explanations and reports.
// Historical scheduling is neither a prediction nor an eligibility restriction.
// The screen and the PDF both print this label, so they cannot describe a course differently
// (owner decision 2026-11-27, policy/provenance/owner-shared-offering-label-2026-11-27.md).
export function courseOfferingInformation(course, policyBundle) {
  const code = course.course || course.code;
  // Only ECO 461 gets a line ("Offered only in Winter."). Other courses in future years are covered by the
  // "Courses in future years" note (owner decision 2026-12-03); a course taken now needs no offering history.
  if (code !== "ECO 461" || course.fixedInProgress || course.source === "verified-offering") return null;
  const advice = policyBundle?.planningAdvice;
  const observations = (advice?.observations || []).filter(row => row.course === code
    && (advice.display?.completedAcademicYears || []).includes(row.academicYear));
  if (!observations.length) return null;
  const years = [...new Set(observations.map(row => row.academicYear))].sort();
  return { label: "Offered only in Winter.",
    detail: `Scheduled in ${years.join(", ")}. Past schedules do not confirm a future offering.`,
    sourceRefs: advice.sourceRefs || [], observations };
}
