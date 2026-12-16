import { courseApprovalTag, courseNeedsApproval, displayMessage } from "./student-language.js";

export function editResultEnding(sourcePlan, plan, changedCourse, messages) {
  // An approval is new when the same course, prerequisite and term did not already need it before this change.
  const approvalKeys = plan => new Set(plan.terms.flatMap(term => term.courses.flatMap(course => (course.approvalRequired || [])
    .map(item => `${course.course}|${item.prerequisite || ""}|${item.authority || ""}|${term.slotId || term.term}`))));
  const before = approvalKeys(sourcePlan);
  const isNewApproval = (course, item, term) => !before.has(`${course.course}|${item.prerequisite || ""}|${item.authority || ""}|${term.slotId || term.term}`);
  // Each new approval says why: the instructor sentence the course checklist uses, or the short tag otherwise.
  const newApprovals = [...new Set(plan.terms.flatMap(term => term.courses.filter(courseNeedsApproval).flatMap(course => {
    const items = course.approvalRequired || [];
    if (!items.length) return sourcePlan.terms.some(old => old.courses.some(item => item.course === course.course && courseNeedsApproval(item))) ? [] : [courseApprovalTag(course, messages)];
    return items.filter(item => isNewApproval(course, item, term)).map(item => item.type === "instructor" && item.prerequisite
      ? displayMessage(messages, "checklist.concurrentPrerequisite", { prerequisite: item.prerequisite, course: course.course }) : `${courseApprovalTag(course, messages)}.`);
  })))];
  const unpublished = changedCourse?.publicationStatus === "PLANNING_PROJECTION";
  const ending = [...newApprovals.map(text => text.replace(/\.?$/, ".")),
    unpublished ? displayMessage(messages, "offering.unpublishedSchedule") : newApprovals.length ? "" : displayMessage(messages, "edit.checksPass")].filter(Boolean).join(" ");
  return ending;
}
