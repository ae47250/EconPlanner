import { readFile } from "node:fs/promises";
import { auditExternalEconomicsPlanComplete } from "../oracle/audit-external-plan.js";

// Adapter that hands a plan the app generated to the independent Oracle.
// Based on tests/economics-planning-profile-matrix.test.js. It renames fields to the Oracle's names,
// fills each approval's type and source from the Oracle's own policy file, and takes saved room and
// overload approvals from the student's own answers, never from the planner's output.
const oraclePolicy = JSON.parse(await readFile(new URL("../oracle/economics-policy.v1.json", import.meta.url), "utf8"));
const oracleSchedule = JSON.parse(await readFile(new URL("../oracle/verified-schedule-2026-2027.json", import.meta.url), "utf8"));

const APPROVAL_TYPES = Object.freeze({
  "CONCURRENT-INTERMEDIATE-ECO-461": "INSTRUCTOR_APPROVAL",
  "CONCURRENT-MATH-ECO-213": "INSTRUCTOR_APPROVAL",
  "CONCURRENT-MATH-ECO-214": "INSTRUCTOR_APPROVAL"
});

function approvalRuleId(approval) {
  if (approval.code === "CONCURRENT_INTERMEDIATE_DEPARTMENT_APPROVAL") {
    return "CONCURRENT-INTERMEDIATE-ECO-461";
  }
  if (approval.code === "CONCURRENT_MATH_INSTRUCTOR_APPROVAL") {
    return approval.course === "ECO 213"
      ? "CONCURRENT-MATH-ECO-213"
      : "CONCURRENT-MATH-ECO-214";
  }
  return approval.ruleId || null;
}

function approvalRule(ruleId) {
  return [...oraclePolicy.concurrencyRules, ...oraclePolicy.permissionRules]
    .find(rule => rule.ruleId === ruleId);
}

function oracleApproval(approval) {
  const ruleId = approvalRuleId(approval);
  return {
    ruleId,
    type: APPROVAL_TYPES[ruleId],
    authority: approval.authority,
    course: approval.course,
    prerequisite: approval.prerequisite ?? null,
    term: approval.term,
    reason: approval.reason,
    sourceRef: approvalRule(ruleId)?.sourceRefs?.[0] || null
  };
}

function oracleCourse(course, term, plan, student) {
  const stale = (plan.feasibility?.enrollmentConditions || []).some(condition => (
    condition.type === "stale_availability"
    && condition.course === course.course
    && condition.term === term.term
  ));
  const value = {
    ...course,
    canonicalCrossListIdentity: [course.course, ...(course.crossListedAs || [])],
    availability: { ...course.availability, ...(stale ? { freshness: "stale" } : {}) },
    provenance: {
      verificationDate: course.provenance?.verifiedOn ?? null,
      sourceReference: course.provenance?.sourceFiles?.[0] ?? null
    },
    ...(course.course === "ECO 461" && course.residency === "hanover"
      ? { institution: "Hanover College" }
      : {}),
    ...(Array.isArray(course.approvalRequired)
      ? { approvalRequired: course.approvalRequired.map(oracleApproval) }
      : {})
  };
  // "Already taking it" exempts a course from several checks, so trust it only when the student's own
  // answers say the course is in progress. Units count only for courses with a published section.
  // A course taken now belongs to the current term only, which is the plan's first term, and appears once.
  const takingNow = (student.courses || []).some(entry => entry.code === course.course && entry.status === "in_progress");
  const inCurrentTerm = plan.terms[0] === term;
  const placements = plan.terms.reduce((count, item) => count + item.courses.filter(entry => entry.course === course.course).length, 0);
  if (course.fixedInProgress && !(takingNow && inCurrentTerm && placements === 1)) delete value.fixedInProgress;
  // A course the student is taking now carries its requirement as trackedRequirementId.
  if (value.fixedInProgress && !value.requirementId && course.trackedRequirementId) value.requirementId = course.trackedRequirementId;
  if (!value.section) {
    delete value.section;
    delete value.units;
  }
  if (!value.institution) delete value.institution;
  return value;
}

// Saved room (reserved units, including study abroad) comes from the student's own answers.
function savedRoom(student, term) {
  const reserved = student.reservedCourseUnits || {};
  const year = Number(String(term.academicYear || "").match(/\d{4}/)?.[0]);
  return {
    reservedOutsideCourseUnits: Number(reserved[term.slotId] ?? 0),
    reservedOutsideCourseUnitsByProjectedTerm: Number.isFinite(year) ? {
      Fall: Number(reserved[`fall-${year}`] || 0),
      Winter: Number(reserved[`winter-${year + 1}`] || 0),
      "Spring/May": Number(reserved[`spring-${year + 1}`] ?? reserved[`may-${year + 1}`] ?? 0)
    } : {}
  };
}

export function auditDisplayedPlan(student, plan, expectedContext) {
  if (!expectedContext) throw new Error("auditDisplayedPlan needs an independently worked-out context");
  return auditExternalEconomicsPlanComplete({
    student: {
      academicStanding: student.academicStanding,
      // A course taken now counts toward requirements. It is listed as completed only when no plan term
      // already holds it, so same-term prerequisite and concurrency checks still see it in its term.
      completedCourses: student.courses
        .filter(course => course.status !== "in_progress" || !plan.terms.some(term => term.courses.some(entry => entry.course === course.code)))
        .map(course => ({ course: course.code })),
      inProgressCourses: student.courses.filter(course => course.status === "in_progress").map(course => ({ course: course.code })),
      termLoadOverrides: student.termLoadOverrides || {}
    },
    expectedContext,
    plan: {
      id: plan.id,
      terms: plan.terms.map(term => ({
        ...term,
        ...savedRoom(student, term),
        courses: term.courses.map(course => oracleCourse(course, term, plan, student))
      }))
    },
    policy: oraclePolicy,
    verifiedSchedule: oracleSchedule
  });
}
