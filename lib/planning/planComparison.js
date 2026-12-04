// Compares Economics plans: plan signatures, how far apart two plans are, and the check that a set of
// plan choices is valid and distinct. Moved out of lib/planning/economics.js (split, 2026-12-04).
import { requirementOptions } from "../policy/requirement-choices.js";
import { runtimePolicyBundle } from "../policy/compat-normalized.js";
import { normalizeStudentCourses } from "../requirements/normalize.js";
import { PLANNING_TERM_INDEX, PLAN_VARIANTS, STATISTICS_OPTIONS } from "./economicsBasics.js";

export const MATH_OPTIONS = requirementOptions(runtimePolicyBundle(), "cognate");

export function validatePlanSet(plans = []) {
  const signatures = plans.map(semanticPlanSignature);
  const uniqueSignatures = new Set(signatures);
  const pairwise = [];
  for (let left = 0; left < plans.length; left += 1) {
    for (let right = left + 1; right < plans.length; right += 1) {
      pairwise.push({
        left: plans[left].label,
        right: plans[right].label,
        different: signatures[left] !== signatures[right]
      });
    }
  }
  const errors = pairwise.filter(pair => !pair.different).map(pair => `${pair.left} and ${pair.right} have the same material schedule.`);
  return {
    valid: plans.length > 0 && plans.length <= PLAN_VARIANTS.length + 1 && uniqueSignatures.size === plans.length && plans.every(plan => plan.validation?.valid !== false),
    planCount: plans.length,
    uniquePlanCount: uniqueSignatures.size,
    pairwise,
    errors
  };
}

function courseTermIndex(term = {}) {
  return Number(term.yearIndex || 0) * 10 + (PLANNING_TERM_INDEX.get(term.termKey) ?? 9);
}

function foundationHistory(student = {}) {
  const completed = new Set(normalizeStudentCourses(student.courses)
    .filter(course => ["completed", "transfer"].includes(course.status))
    .map(course => course.code));
  return {
    eco113: completed.has("ECO 113"),
    eco114: completed.has("ECO 114"),
    mathematics: MATH_OPTIONS.some(code => completed.has(code)),
    statistics: STATISTICS_OPTIONS.some(code => completed.has(code))
  };
}

function foundationPlacementTimes(plan = {}) {
  const placements = {};
  for (const term of plan.terms || []) {
    for (const course of term.courses || []) {
      const time = courseTermIndex(term);
      if (course.course === "ECO 113") placements.eco113 = Math.min(placements.eco113 ?? time, time);
      if (course.course === "ECO 114") placements.eco114 = Math.min(placements.eco114 ?? time, time);
      if (MATH_OPTIONS.includes(course.course)) placements.mathematics = Math.min(placements.mathematics ?? time, time);
      if (STATISTICS_OPTIONS.includes(course.course)) placements.statistics = Math.min(placements.statistics ?? time, time);
    }
  }
  return placements;
}

export function planDifferentiationMetrics(plan = {}, student = {}) {
  const courses = (plan.terms || []).flatMap(term => (term.courses || []).map(course => ({ term, course })));
  const yearCount = Math.max(
    Number(plan.planningContext?.remainingYears || 0),
    ...courses.map(({ term }) => Number(term.yearIndex || 0) + 1),
    0
  );
  const yearLoadVector = Array.from({ length: yearCount }, (_item, yearIndex) => (
    courses.filter(({ term }) => Number(term.yearIndex || 0) === yearIndex)
      .reduce((sum, { course }) => sum + (Number.isFinite(Number(course.units)) ? Number(course.units) : 1), 0)
  ));
  const firstAdvancedTime = Math.min(...courses
    .filter(({ course }) => /^ECO (2\d{2}|3\d{2}|4\d{2})$/.test(course.course) && course.course !== "ECO 257")
    .map(({ term }) => courseTermIndex(term)));
  const hasNewAdvancedWork = Number.isFinite(firstAdvancedTime);
  const history = foundationHistory(student);
  const placements = foundationPlacementTimes(plan);
  const foundationKeys = ["eco113", "eco114", "mathematics", "statistics"];
  const foundationNumerator = hasNewAdvancedWork
    ? foundationKeys.filter(key => history[key] || Number(placements[key]) < firstAdvancedTime).length
    : 0;
  const foundationDenominator = hasNewAdvancedWork ? foundationKeys.length : 0;
  const weightedUnits = courses.reduce((sum, { course }) => sum + (Number.isFinite(Number(course.units)) ? Number(course.units) : 1), 0);
  const backloadingIndex = weightedUnits
    ? courses.reduce((sum, { term, course }) => (
      sum + (Number.isFinite(Number(course.units)) ? Number(course.units) : 1) * (Number(term.yearIndex || 0) + 1)
    ), 0) / weightedUnits
    : 0;
  return {
    yearLoadVector,
    foundationFirst: {
      numerator: foundationNumerator,
      denominator: foundationDenominator,
      rate: foundationDenominator ? foundationNumerator / foundationDenominator : 1,
      emptyDenominatorBehavior: "RATE_IS_1_WHEN_NO_NEW_INTERMEDIATE_OR_HIGHER_ECONOMICS_COURSE_IS_PLANNED"
    },
    backloadingIndex
  };
}

function materialCourseFacts(course = {}) {
  return {
    source: course.source || null,
    provenance: course.scheduleProvenance || course.publicationStatus || null,
    availability: course.availability?.status || null,
    seatsOpen: Number.isFinite(course.availability?.seatsOpen) ? course.availability.seatsOpen : null,
    capacity: Number.isFinite(course.availability?.capacity) ? course.availability.capacity : null,
    meeting: course.meeting?.days?.length
      ? `${course.meeting.days.join(",")}:${course.meeting.startMinutes ?? "?"}:${course.meeting.endMinutes ?? "?"}`
      : null,
    approval: (course.approvalRequired || []).map(item => `${item.type}:${item.prerequisite}:${item.reason}`).sort(),
    historicalPriority: course.historicalPriority || null
  };
}

function materialPlacementMap(plan = {}) {
  const fixed = new Map();
  const electives = [];
  for (const term of plan.terms || []) {
    for (const course of term.courses || []) {
      const placement = { course: course.course, slot: term.slotId || term.term, yearIndex: Number(term.yearIndex || 0), termKey: term.termKey || null, facts: materialCourseFacts(course) };
      if (String(course.requirementId || "").startsWith("eco-elective")) electives.push(placement);
      else fixed.set(course.requirementId || course.course, placement);
    }
  }
  electives.sort((left, right) => `${left.yearIndex}:${left.termKey}:${left.slot}`.localeCompare(`${right.yearIndex}:${right.termKey}:${right.slot}`));
  return { fixed, electives };
}

export function materialPlanDistance(left = {}, right = {}) {
  const leftMap = materialPlacementMap(left);
  const rightMap = materialPlacementMap(right);
  const keys = new Set([...leftMap.fixed.keys(), ...rightMap.fixed.keys()]);
  const changedFixed = [...keys].filter(key => JSON.stringify(leftMap.fixed.get(key) || null) !== JSON.stringify(rightMap.fixed.get(key) || null));
  const fixedTiming = [...keys].filter(key => (
    JSON.stringify(leftMap.fixed.get(key) && { slot: leftMap.fixed.get(key).slot, yearIndex: leftMap.fixed.get(key).yearIndex, termKey: leftMap.fixed.get(key).termKey })
    !== JSON.stringify(rightMap.fixed.get(key) && { slot: rightMap.fixed.get(key).slot, yearIndex: rightMap.fixed.get(key).yearIndex, termKey: rightMap.fixed.get(key).termKey })
  ));
  const electiveTiming = JSON.stringify(leftMap.electives.map(item => [item.slot, item.yearIndex, item.termKey]))
    === JSON.stringify(rightMap.electives.map(item => [item.slot, item.yearIndex, item.termKey])) ? 0 : 1;
  const leftFacts = [...leftMap.fixed.values(), ...leftMap.electives].map(item => item.facts);
  const rightFacts = [...rightMap.fixed.values(), ...rightMap.electives].map(item => item.facts);
  const factChange = selector => JSON.stringify(leftFacts.map(selector).sort()) === JSON.stringify(rightFacts.map(selector).sort()) ? 0 : 1;
  const approvalConditions = factChange(item => item.approval);
  const verification = factChange(item => `${item.source}:${item.provenance}`);
  const availability = factChange(item => `${item.availability}:${item.seatsOpen}:${item.capacity}`);
  const conflicts = factChange(item => item.meeting);
  const offeringRisk = factChange(item => item.historicalPriority);
  const horizonChanged = String(left.planningContext?.expectedGraduationTerm || "") !== String(right.planningContext?.expectedGraduationTerm || "") ? 1 : 0;
  const total = fixedTiming.length + electiveTiming + approvalConditions + verification + availability + conflicts + offeringRisk + horizonChanged;
  return {
    nonInterchangeableRequirementTiming: fixedTiming.length,
    changedNonInterchangeableRequirements: changedFixed,
    genericElectiveTiming: electiveTiming,
    approvalConditions,
    verification,
    availability,
    conflicts,
    offeringRisk,
    horizonChanged,
    total,
    materiallyDifferent: total > 0
  };
}

export function semanticPlanSignature(plan) {
  return JSON.stringify({
    graduationTerm: plan?.planningContext?.expectedGraduationTerm || null,
    planningPace: plan?.planningContext?.planningPace || null,
    earlyGraduation: Boolean(plan?.planningContext?.earlyGraduation),
    extendedGraduation: Boolean(plan?.planningContext?.extendedGraduation),
    status: plan?.feasibilityStatus || null,
    verification: plan?.feasibility?.verification || null,
    approvalDimensions: (plan?.feasibility?.requiredApprovals || [])
      .map(item => `${item.type}:${item.reason}:${item.prerequisite}`)
      .sort(),
    conditionDimensions: (plan?.feasibility?.enrollmentConditions || [])
      .map(item => `${item.type}:${item.term || ""}`)
      .sort(),
    terms: (plan?.terms || []).map(term => ({
      slot: term.slotId || term.term,
      courses: (term.courses || []).map(course => {
        const interchangeableElective = String(course.requirementId || "").startsWith("eco-elective");
        return {
          requirement: interchangeableElective ? "eco-elective" : course.requirementId || null,
          course: interchangeableElective ? null : course.course,
          section: interchangeableElective ? null : (course.section || null),
          source: course.source,
          availability: course.availability?.status || null,
          seatsOpen: Number.isFinite(course.availability?.seatsOpen) ? course.availability.seatsOpen : null,
          capacity: Number.isFinite(course.availability?.capacity) ? course.availability.capacity : null,
          meeting: course.meeting?.days?.length
            ? `${course.meeting.days.join(",")}:${course.meeting.startMinutes ?? "?"}:${course.meeting.endMinutes ?? "?"}`
            : null,
          approvals: (course.approvalRequired || []).map(item => `${item.type}:${item.prerequisite}:${item.reason}`).sort()
        };
      }).sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right)))
    }))
  });
}
