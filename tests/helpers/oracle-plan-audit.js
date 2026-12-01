import { readFile } from "node:fs/promises";
import { auditExternalEconomicsPlanComplete } from "../oracle/audit-external-plan.js";

// Adapter that hands a plan exactly as the app shows it to the independent Oracle.
// Copied from tests/economics-planning-profile-matrix.test.js so that test stays untouched.
const oraclePolicy = JSON.parse(await readFile(new URL("../oracle/economics-policy.v1.json", import.meta.url), "utf8"));
const oracleSchedule = JSON.parse(await readFile(new URL("../oracle/verified-schedule-2026-2027.json", import.meta.url), "utf8"));

const APPROVAL_TYPES = Object.freeze({
  "CONCURRENT-INTERMEDIATE-ECO-461": "INSTRUCTOR_APPROVAL",
  "CONCURRENT-MATH-ECO-213": "INSTRUCTOR_APPROVAL",
  "CONCURRENT-MATH-ECO-214": "INSTRUCTOR_APPROVAL"
});
const CLASSIFIED_CONFIRMED_DEFECT_CODES = new Set([
  "SCHEDULE_FUTURE_SOURCE_NOT_EXPLICIT"
]);
const CLASSIFIED_POLICY_REVIEW_CODES = new Set([
  "REVIEW-ADVANCED-COURSE-PREREQUISITE-CLOSURE",
  "SCHEDULE_SECTION_FULL_REVIEW"
]);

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

function oracleCourse(course, term, plan) {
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
  if (!value.section) delete value.section;
  if (!value.institution) delete value.institution;
  return value;
}

export function auditDisplayedPlan(student, plan) {
  return auditExternalEconomicsPlanComplete({
    student: {
      academicStanding: student.academicStanding,
      // Taking-now courses also count toward requirements (the oracle's requirement check reads this list only).
      completedCourses: student.courses.map(course => ({ course: course.code })),
      inProgressCourses: student.courses.filter(course => course.status === "in_progress").map(course => ({ course: course.code }))
    },
    expectedContext: plan.planningContext,
    plan: {
      id: plan.id,
      terms: plan.terms.map(term => ({
        ...term,
        courses: term.courses.map(course => oracleCourse(course, term, plan))
      }))
    },
    policy: oraclePolicy,
    verifiedSchedule: oracleSchedule
  });
}

export function oracleClassification(audit) {
  const reviews = audit.reviewItems.filter(item => item.code !== "RULE_FAMILY_NOT_CHECKED");
  if (audit.violations.length) return "CONFIRMED_DEFECT";
  if (reviews.length) return "POLICY_REVIEW";
  return "CURRENT_CONTRACT";
}

