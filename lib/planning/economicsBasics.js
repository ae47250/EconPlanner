// Shared planning basics for the Economics planner: plan variants, term order, planning slots and small
// course helpers. Moved out of lib/planning/economics.js (split, 2026-12-03).
import { requirementOptions } from "../policy/requirement-choices.js";
import { canonicalTermId } from "../decision-engine/placement.js";
import { buildPlanningSlots } from "./horizon.js";
import { economicsPlanningStrategyContract } from "../catalog/policy-releases.js";
import { runtimePolicyBundle } from "../policy/compat-normalized.js";
import { plannedCourseUnits, termLoadCapacity, termLoadEvidenceForSlot } from "../policy/term-load.js";
import { scheduleCoverageForCourse } from "../policy/schedule-coverage.js";
import { normalizeStudentCourses } from "../requirements/normalize.js";
import { plannerTrackedTermLoad } from "./distribution.js";

const LEGACY_TERM_ORDER = ["Fall", "Winter", "May"];

export const PLANNING_TERM_INDEX = new Map(["Fall", "Winter", "Spring", "May", "Summer"].map((term, index) => [term, index]));

export const STATISTICS_OPTIONS = requirementOptions(runtimePolicyBundle(), "statistics");

export const MATH_OPTIONS = requirementOptions(runtimePolicyBundle(), "cognate");

const STRATEGY_CONTRACT = economicsPlanningStrategyContract();

function strategyVariantFromPolicy(id) {
  const strategy = STRATEGY_CONTRACT.strategies.find(item => item.id === id);
  if (!strategy) throw new Error(`Missing compiled Economics planning strategy ${id}.`);
  return Object.freeze({
    id: strategy.id,
    label: strategy.publicLabel,
    strategy: strategy.id,
    description: strategy.definition,
    eligibility: strategy.eligibility,
    rankingPreferences: strategy.rankingPreferences
  });
}

export const PLAN_VARIANTS = [
  strategyVariantFromPolicy("balanced"),
  strategyVariantFromPolicy("explore-first")
];

export const EARLY_GRADUATION_VARIANT = strategyVariantFromPolicy("one-year-early");

const REQUIREMENT_PLANNING_PRIORITY = new Map([
  ["eco-113", 1],
  ["eco-114", 2],
  ["cognate", 3],
  ["statistics", 4],
  ["finance", 5],
  ["eco-213", 6],
  ["eco-214", 7],
  ["eco-elective-1", 8],
  ["eco-elective-2", 9],
  ["eco-elective-3", 10],
  ["eco-elective-4", 11],
  ["eco-461", 12]
]);

function legacySlots() {
  return LEGACY_TERM_ORDER.map((termKey, index) => ({
    id: termKey.toLowerCase(),
    termKey,
    scheduleTerm: termKey,
    label: termKey,
    displayTerm: termKey === "May" ? "Spring/May" : termKey,
    academicYear: null,
    yearIndex: 0,
    absoluteStandingIndex: 3,
    isSummer: false,
    order: index
  }));
}

export function normalizedAcademicYear(value) {
  return value ? String(value).replace(/-/g, "/") : null;
}

export function isEconomicCourse(code) {
  return String(code).startsWith("ECO ");
}

function fixedInProgressCourses(student, mapping, courseCatalog = []) {
  const assignmentByCode = new Map((mapping?.assignments || [])
    .filter(item => item.status === "in_progress")
    .map(item => [item.code, item]));
  const titleByCode = new Map(courseCatalog.map(course => [course.code, course.title]));
  return normalizeStudentCourses(student.courses)
    .filter(course => course.status === "in_progress")
    .map(course => {
      const assignment = assignmentByCode.get(course.code);
      return {
        course: course.code,
        title: course.title || titleByCode.get(course.code) || course.code,
        units: Number(course.units || 1),
        source: "student-in-progress",
        fixedInProgress: true,
        plannerTracked: Boolean(assignment),
        trackedRequirementId: assignment?.slotId || null,
        studentStatus: "in_progress"
      };
    });
}

export function planSlotsFor(student, planningContext, mapping = null, courseCatalog = [], policyBundle = runtimePolicyBundle()) {
  if (planningContext?.hasExplicitDate) {
    const fixedCourses = planningContext.currentTermPlanningWindow
      ? fixedInProgressCourses(student, mapping, courseCatalog)
      : [];
    return buildPlanningSlots(planningContext).map((slot, order) => {
      const termLoadEvidence = termLoadEvidenceForSlot(student, slot);
      const reservedCourseUnits = Number(student.reservedCourseUnits?.[slot.id]
        ?? student.reservedCourseUnits?.[slot.label]
        ?? 0);
      const slotFixedCourses = slot.isCurrentTerm ? fixedCourses.map(course => {
        const exactTerm = policyBundle.indexes.offeringByTerm[canonicalTermId(slot)];
        const sections = exactTerm?.sections.filter(section => section.course === course.course || section.crossListedAs.includes(course.course)) || [];
        // A single published section establishes the meeting without guessing
        // which section a student selected when several are offered.
        if (sections.length !== 1 || scheduleCoverageForCourse(exactTerm,course.course).coverage !== "COMPLETE") return course;
        const section = sections[0];
        const minutes = time => time ? time.split(":").reduce((hours, value) => hours * 60 + Number(value), 0) : null;
        return {...course,section:section.sectionId.split("-").at(-1),meeting:{...section.meeting,startMinutes:minutes(section.meeting?.startTime),endMinutes:minutes(section.meeting?.endTime)}};
      }) : [];
      const activeCourseUnits = termLoadCapacity(policyBundle, { ...slot, termLoadEvidence }).activeCourseUnits;
      const remainingPlannerCapacity = slot.newCoursesAllowed === false
        ? 0
        : Math.max(0, activeCourseUnits - reservedCourseUnits - plannedCourseUnits(slotFixedCourses));
      return {
        ...slot,
        order,
        termLoadEvidence,
        reservedCourseUnits,
        activeCourseUnits,
        fixedCourses: slotFixedCourses,
        fixedCourseCount: slotFixedCourses.length,
        fixedTrackedCourseCount: slotFixedCourses.filter(course => course.plannerTracked).length,
        fixedEconomicsCourseCount: slotFixedCourses.filter(course => isEconomicCourse(course.course)).length,
        remainingPlannerCapacity
      };
    });
  }
  return legacySlots();
}

export function remainingRequirements(mapping) {
  const unresolved = mapping?.projectedAfterInProgress?.optimistic?.unresolved
    || mapping?.optimistic?.unresolved
    || [];
  return [...unresolved].sort((left, right) => (
    (REQUIREMENT_PLANNING_PRIORITY.get(left.requirementId) ?? 50)
      - (REQUIREMENT_PLANNING_PRIORITY.get(right.requirementId) ?? 50)
      || left.requirementId.localeCompare(right.requirementId)
  ));
}

export function annualCourseCounts(plan, targetYearCounts) {
  return targetYearCounts.map((_, yearIndex) => (
    (plan?.terms || [])
      .filter(term => term.yearIndex === yearIndex)
      .reduce((sum, term) => sum + plannerTrackedTermLoad(term), 0)
  ));
}

export function distributionDesignLabel(strategy) {
  return [...PLAN_VARIANTS, EARLY_GRADUATION_VARIANT]
    .find(variant => variant.strategy === strategy)?.label || "preferred";
}
