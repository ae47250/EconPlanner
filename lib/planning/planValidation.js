// Checks a generated Economics plan against the schedule, the planning horizon, prerequisites, loads and
// requirements. Moved out of lib/planning/economics.js (split, 2026-12-03).
import { extraCourseError } from "./extra-courses.js";
import { electiveMaximum100, electivePlaceholderMinimumLevel } from "../policy/requirement-choices.js";
import { canonicalTerm } from "../decision-engine/placement.js";
import { buildPlanningSlots, resolvePlanningContext } from "./horizon.js";
import { evaluatePlan as evaluatePolicyPlan } from "../decision-engine/plan.js";
import { normalizeStudentFacts } from "../decision-engine/student-facts.js";
import { runtimeEconomicsSchedule, runtimePolicyBundle } from "../policy/compat-normalized.js";
import { plannedCourseUnits, termLoadCapacity } from "../policy/term-load.js";
import { buildDegreeDesignationInformation } from "./degree-designations.js";
import { creditReviewSummaries, studentFacingPlanReviewMessage } from "./plan-presentation.js";
import { displayMessage, studentTermLabel } from "./student-language.js";
import { normalizeStudentCourses } from "../requirements/normalize.js";
import { availabilityIsStale, canonicalScheduleCode, meetingsConflict, normalizeEconomicsSchedule, scheduleOfferings } from "./scheduleProvider.js";
import { evaluatePlanPrerequisites } from "./prerequisiteEvaluator.js";
import { plannerTrackedTermLoad, termShapePenalty } from "./distribution.js";
import { buildRequirementAllocation, requirementAllocationSummary } from "./requirementAllocation.js";
import { buildPlanNotices, planPublicationStatus } from "./notices.js";
import { PLANNING_TERM_INDEX, STATISTICS_OPTIONS, annualCourseCounts, distributionDesignLabel, isEconomicCourse, normalizedAcademicYear, planSlotsFor, remainingRequirements } from "./economicsBasics.js";

const STATISTICS_REQUIREMENT = "Statistics requirement";

const SUPPORTING_REQUIREMENT_PLACEHOLDERS = new Map([
  [STATISTICS_REQUIREMENT, "statistics"],
  ["Mathematics cognate", "cognate"],
  ["Finance requirement", "finance"]
]);

function is100LevelEconomicsCourse(code) {
  return /^ECO 1\d{2}$/.test(String(code || "").trim());
}

export function assigned100LevelElectives(mapping = {}) {
  return [...new Set((mapping.assignments || [])
    .filter(assignment => (
      String(assignment.slotId || "").startsWith("eco-elective")
      && is100LevelEconomicsCourse(assignment.code)
    ))
    .map(assignment => assignment.code))];
}

function normalizedTermKey(value) {
  const normalized = String(value || "").trim().toLowerCase().replace(/\s+/g, " ");
  if (/^(spring(?:\/may)?|may)(?:\s|$)/.test(normalized)) return "Spring";
  if (/^fall(?:\s|$)/.test(normalized)) return "Fall";
  if (/^winter(?:\s|$)/.test(normalized)) return "Winter";
  if (/^summer(?:\s|$)/.test(normalized)) return "Summer";
  if (["tbc", "term to be confirmed"].includes(normalized)) return "TBC";
  return null;
}

function normalizedDays(value) {
  const aliases = new Map([
    ["mon", "Mon"], ["monday", "Mon"],
    ["tue", "Tue"], ["tues", "Tue"], ["tuesday", "Tue"],
    ["wed", "Wed"], ["wednesday", "Wed"],
    ["thu", "Thu"], ["thur", "Thu"], ["thurs", "Thu"], ["thursday", "Thu"],
    ["fri", "Fri"], ["friday", "Fri"]
  ]);
  const days = Array.isArray(value) ? value : String(value || "").split(",");
  return [...new Set(days
    .map(day => aliases.get(String(day).trim().toLowerCase()) || String(day).trim())
    .filter(Boolean))].sort();
}

function normalizedTimeMinutes(value, fallback) {
  const cleaned = String(value || "").trim().replaceAll(".", "");
  const twelveHour = cleaned.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (twelveHour) {
    let hour = Number(twelveHour[1]) % 12;
    if (twelveHour[3].toUpperCase() === "PM") hour += 12;
    return hour * 60 + Number(twelveHour[2]);
  }
  const twentyFourHour = cleaned.match(/^([01]?\d|2[0-3]):([0-5]\d)$/);
  if (twentyFourHour) return Number(twentyFourHour[1]) * 60 + Number(twentyFourHour[2]);
  return Number.isFinite(Number(fallback)) ? Number(fallback) : null;
}

function normalizedAvailabilityStatus(value) {
  const status = String(value || "unknown").trim().toLowerCase();
  if (["full", "closed"].includes(status)) return status;
  if (["waitlist", "waitlisted"].includes(status)) return "waitlisted";
  return status === "open" ? "open" : "unknown";
}

function normalizedSourceFiles(value) {
  return (Array.isArray(value) ? value : [])
    .map(item => String(item).trim().replaceAll("\\", "/"))
    .filter(Boolean)
    .sort();
}

function scheduleIntegrityErrors(course, canonicalOffering, term, schedule) {
  if (!canonicalOffering || !["verified-offering", "summer-last-resort"].includes(course.source)) return [];
  const mismatches = [];
  const noteMismatch = field => mismatches.push(`${course.course}-${course.section} does not match the canonical verified schedule for ${field}.`);
  const canonicalCourse = canonicalScheduleCode(schedule, course.course);
  if (canonicalCourse !== canonicalOffering.course) noteMismatch("course identity");
  if (String(course.section || "").trim() !== String(canonicalOffering.section || "").trim()) noteMismatch("section");
  if (normalizedAcademicYear(course.academicYear) !== normalizedAcademicYear(canonicalOffering.academicYear)) noteMismatch("academic year");
  if (normalizedTermKey(course.term) !== normalizedTermKey(canonicalOffering.term)) noteMismatch("term");
  if (normalizedAcademicYear(term.academicYear) !== normalizedAcademicYear(canonicalOffering.academicYear)
    || normalizedTermKey(term.scheduleTerm || term.termKey) !== normalizedTermKey(canonicalOffering.term)) {
    noteMismatch("plan term");
  }

  const meeting = course.meeting || {};
  const canonicalMeeting = canonicalOffering.meeting || {};
  if (canonicalMeeting.days?.length
    && JSON.stringify(normalizedDays(meeting.days)) !== JSON.stringify(normalizedDays(canonicalMeeting.days))) {
    noteMismatch("meeting days");
  }
  if (normalizedTimeMinutes(canonicalMeeting.startTime, canonicalMeeting.startMinutes) !== null
    && normalizedTimeMinutes(meeting.startTime, meeting.startMinutes)
      !== normalizedTimeMinutes(canonicalMeeting.startTime, canonicalMeeting.startMinutes)) {
    noteMismatch("meeting start time");
  }
  if (normalizedTimeMinutes(canonicalMeeting.endTime, canonicalMeeting.endMinutes) !== null
    && normalizedTimeMinutes(meeting.endTime, meeting.endMinutes)
      !== normalizedTimeMinutes(canonicalMeeting.endTime, canonicalMeeting.endMinutes)) {
    noteMismatch("meeting end time");
  }

  const availability = course.availability || {};
  const canonicalAvailability = canonicalOffering.availability || {};
  if (normalizedAvailabilityStatus(availability.status) !== normalizedAvailabilityStatus(canonicalAvailability.status)) {
    noteMismatch("availability status");
  }
  for (const field of ["seatsOpen", "capacity"]) {
    if (Number.isFinite(canonicalAvailability[field]) && Number(availability[field]) !== canonicalAvailability[field]) {
      noteMismatch(`availability ${field}`);
    }
  }

  if (String(course.verificationStatus || "").trim().toLowerCase()
    !== String(canonicalOffering.verificationStatus || "").trim().toLowerCase()) {
    noteMismatch("verification status");
  }
  const provenance = course.provenance || {};
  const canonicalProvenance = canonicalOffering.provenance || {};
  for (const field of [
    "sourceType",
    "sourceDocumentDate",
    "screenshotRetrievedOn",
    "repositoryIngestedOn",
    "humanVerifiedOn",
    "verifiedOn",
    "normalizationCheck"
  ]) {
    if (canonicalProvenance[field] != null
      && String(provenance[field] ?? "").trim() !== String(canonicalProvenance[field]).trim()) {
      noteMismatch(`provenance ${field}`);
    }
  }
  if (canonicalProvenance.sourceFiles?.length
    && JSON.stringify(normalizedSourceFiles(provenance.sourceFiles))
      !== JSON.stringify(normalizedSourceFiles(canonicalProvenance.sourceFiles))) {
    noteMismatch("provenance source files");
  }
  return mismatches;
}

function planningHorizonErrors(plan, context) {
  const startYear = Number(context?.startYear);
  const graduationYear = Number(context?.expectedGraduationYear);
  if (!Number.isInteger(startYear) || !Number.isInteger(graduationYear) || graduationYear <= startYear) return [];
  const errors = [];
  const allowedSlots = context?.hasExplicitDate
    ? buildPlanningSlots(context)
    : [];
  const allowedByIdentity = new Map(allowedSlots.map(slot => [
    `${normalizedAcademicYear(slot.academicYear)}:${normalizedTermKey(slot.termKey)}`,
    slot
  ]));
  const allowedStandingByYearIndex = new Map();
  for (const slot of allowedSlots) {
    if (!allowedStandingByYearIndex.has(slot.yearIndex)) {
      allowedStandingByYearIndex.set(slot.yearIndex, slot);
    }
  }

  for (const term of plan?.terms || []) {
    const academicYear = normalizedAcademicYear(term.academicYear);
    const yearMatch = academicYear?.match(/^(\d{4})\/(\d{4})$/);
    const academicStart = yearMatch && Number(yearMatch[2]) === Number(yearMatch[1]) + 1
      ? Number(yearMatch[1])
      : null;
    const termKey = normalizedTermKey(term.termKey || term.scheduleTerm || term.term);
    const yearIndex = Number(term.yearIndex);
    const hasYearIndex = Number.isInteger(yearIndex);
    const withinYearRange = Number.isInteger(academicStart)
      && academicStart >= startYear
      && academicStart < graduationYear;
    const consistentYearIndex = termKey === "TBC" && !hasYearIndex
      ? true
      : hasYearIndex
        && yearIndex >= 0
        && yearIndex < graduationYear - startYear
        && academicStart === startYear + yearIndex;

    if (!withinYearRange || !consistentYearIndex || !termKey) {
      errors.push(`${term.term || "A planned term"} is outside the terms in your plan.`);
      continue;
    }
    const authoritativeYearSlot = allowedStandingByYearIndex.get(yearIndex);
    if (allowedSlots.length
      && (!authoritativeYearSlot
        || Number(term.absoluteStandingIndex) !== Number(authoritativeYearSlot.absoluteStandingIndex))) {
      errors.push(`${term.term || "A planned term"} does not match its authoritative projected standing.`);
    }
    if (authoritativeYearSlot
      && term.seniorStandingBasis
      && term.seniorStandingBasis !== authoritativeYearSlot.seniorStandingBasis) {
      errors.push(`${term.term || "A planned term"} has an invalid senior-standing basis.`);
    }
    if (termKey === "TBC") {
      if (!term.isPlaceholder
        || (term.slotId && term.slotId !== `term-to-confirm-${academicYear}`)) {
        errors.push(`${term.term || "A planned term"} is not a valid planning-horizon placeholder.`);
      }
      continue;
    }
    if (termKey === "Summer" && academicStart >= graduationYear - 1) {
      errors.push(`${term.term || "A planned term"} occurs after the final permitted planning slot.`);
      continue;
    }

    const identity = `${academicYear}:${termKey}`;
    const allowedSlot = allowedByIdentity.get(identity);
    if (allowedSlots.length && !allowedSlot) {
      errors.push(`${term.term || "A planned term"} is outside the terms in your plan.`);
      continue;
    }
    const calendarYear = academicStart + (termKey === "Fall" ? 0 : 1);
    const expectedSlotId = `${termKey.toLowerCase()}-${calendarYear}`;
    const expectedTerm = termKey === "Spring" ? `Spring/May ${calendarYear}` : `${termKey} ${calendarYear}`;
    if (term.slotId !== (allowedSlot?.id || expectedSlotId)
      || normalizedTermKey(term.term) !== termKey
      || !String(term.term || "").includes(String(calendarYear))
      || (termKey === "Spring" && normalizedTermKey(expectedTerm) !== normalizedTermKey(term.term))) {
      errors.push(`${term.term || "A planned term"} does not match its authoritative planning slot.`);
    }
  }
  return errors;
}

function isAfterCurrentPlanningTerm(term, context) {
  if (!context) return true;
  if (context.isSummer) return true;
  if ((term.yearIndex ?? 0) > 0) return true;
  if (term.isPlaceholder) return term.inProgressPrerequisitesAvailable === true;
  const termIndex = PLANNING_TERM_INDEX.get(term.termKey);
  return Number.isInteger(termIndex) && termIndex > context.startTermIndex;
}

function isSeniorWinterOnly(code, slot, student, context, bundle = runtimePolicyBundle()) {
  const termRule = bundle.indexes.byRuleId["CAPSTONE-WINTER-ONLY"];
  const standingRule = bundle.indexes.byRuleId["CAPSTONE-SENIOR-STANDING"];
  if (code !== termRule.condition.course) return true;
  if (!termRule.effect.allowedCanonicalTerms.includes(canonicalTerm(slot.termKey))) return false;
  if (context) return slot.absoluteStandingIndex >= standingRule.effect.normalStandingBeginsCollegeYear - 1;
  return String(student.academicStanding || "").toUpperCase() === standingRule.effect.requiredStanding;
}

function canCountCompletedCourse(course) {
  const rule = runtimePolicyBundle().indexes.byRuleId["CAPSTONE-HANOVER-RESIDENCY"];
  if (course.code !== rule.condition.course || rule.effect.transferEquivalencyPermitted) return true;
  return !["transfer", "uncertain"].includes(course.status);
}

function termCapacity(slot, _planningMode = "standard") {
  const reserved = Math.max(0, Number(slot.reservedCourseUnits || 0));
  const load = termLoadCapacity(runtimePolicyBundle(), slot);
  const total = Math.max(0, load.activeCourseUnits - reserved);
  if (slot.isPlaceholder) return {
    total,
    economics: Infinity
  };
  if (slot.termKey === "Spring" || slot.termKey === "May" || slot.termKey === "Summer") {
    return { total, economics: 1 };
  }
  return {
    total,
    economics: Infinity
  };
}

export function validatePreferredDistribution(plan) {
  const targets = plan?.distribution?.targetYearCounts;
  if (!Array.isArray(targets) || !targets.length) {
    return {
      applicable: false,
      valid: true,
      exact: true,
      annualDistance: 0,
      targetYearCounts: [],
      actualYearCounts: [],
      errors: [],
      warnings: []
    };
  }

  const actual = annualCourseCounts(plan, targets);
  const annualDistance = targets.reduce((sum, target, yearIndex) => (
    sum + Math.abs(target - actual[yearIndex])
  ), 0);
  const actualTermLoads = Object.fromEntries((plan?.terms || [])
    .filter(term => !term.isSummer)
    .map(term => [term.slotId, plannerTrackedTermLoad(term)]));
  const termShapeDistance = termShapePenalty(plan, plan.distribution);
  const allowedDistance = Number(plan?.preferredDistributionException?.allowedAnnualDistance);
  const exceptionCounts = plan?.preferredDistributionException?.actualYearCounts;
  const exceptionTargets = plan?.preferredDistributionException?.targetYearCounts;
  const matchesException = Array.isArray(exceptionCounts)
    && exceptionCounts.length === actual.length
    && exceptionCounts.every((count, yearIndex) => count === actual[yearIndex]);
  const exceptionTargetMatches = Array.isArray(exceptionTargets)
    && exceptionTargets.length === targets.length
    && exceptionTargets.every((count, yearIndex) => count === targets[yearIndex]);
  const exceptionDistance = Array.isArray(exceptionCounts)
    ? targets.reduce((sum, target, yearIndex) => sum + Math.abs(target - Number(exceptionCounts[yearIndex] || 0)), 0)
    : Number.NaN;
  const exactSearchProof = (plan?.search?.attempts || []).find(attempt => attempt.preferredDistributionRequired === true);
  const exceptionApplies = Number.isFinite(allowedDistance)
    && allowedDistance > 0
    && exceptionTargetMatches
    && exceptionDistance === allowedDistance
    && exactSearchProof?.complete === true
    && Number(exactSearchProof.validSolutionCount || 0) === 0;
  const valid = annualDistance === 0 || (exceptionApplies && (
    annualDistance < allowedDistance
    || (annualDistance === allowedDistance && matchesException)
  ));
  const design = distributionDesignLabel(plan?.distribution?.strategy);
  const mismatchMessage = `This plan puts a different number of courses in each year than the usual ${design} plan.`;

  return {
    applicable: true,
    valid,
    exact: annualDistance === 0 && termShapeDistance === 0,
    design,
    annualDistance,
    allowedAnnualDistance: exceptionApplies ? allowedDistance : 0,
    targetYearCounts: [...targets],
    actualYearCounts: actual,
    fixedTrackedOccupancy: plan.distribution.fixedTrackedOccupancy || { total: 0, byYear: [], byTerm: {} },
    unresolvedTarget: Number(plan.distribution.unresolvedTarget || 0),
    actualTermLoads,
    preferredLegalTermShapes: plan.distribution.preferredTermShapeTiersByYear || {},
    termShapeDistance,
    exactPreferredPacingAvailable: plan.distribution.capacitySufficient !== false,
    exactPreferredPacingFound: annualDistance === 0 && termShapeDistance === 0,
    capacityReasonForDeviation: plan.distribution.capacitySufficient === false
      ? "INSUFFICIENT_AUTHORITATIVE_REMAINING_CAPACITY"
      : null,
    errors: valid ? [] : [mismatchMessage],
    warnings: []
  };
}

export function validateGeneratedPlan(plan, {
  student = {},
  mapping,
  schedule,
  prerequisites = {},
  context = null,
  policyBundle = runtimePolicyBundle(),
  enforcePlanIntegrity = false
} = {}) {
  const errors = [];
  const errorCodes = [];
  const integrityErrors = [];
  const warnings = [];
  const normalizedSchedule = normalizeEconomicsSchedule(schedule || runtimeEconomicsSchedule());
  const requirementsById = new Map((mapping?.requirements || []).map(requirement => [requirement.id, requirement]));
  const requirementLabel = id => requirementsById.get(id)?.label || id;
  const courses = normalizeStudentCourses(student.courses);
  const completedCodes = new Set(courses
    .filter(course => ["completed", "transfer"].includes(course.status) && canCountCompletedCourse(course))
    .map(course => course.code));
  const inProgressCodes = new Set(courses
    .filter(course => course.status === "in_progress" && canCountCompletedCourse(course))
    .map(course => course.code));
  const selectedCodes = new Set([...completedCodes, ...inProgressCodes]);
  const seenCourses = new Set();
  const seenRequirements = new Set();
  const seenFixedInProgress = new Set();
  const availableCodes = new Set(completedCodes);
  const hasAssigned100LevelElective = assigned100LevelElectives(mapping).length >= electiveMaximum100(policyBundle);
  let planned100LevelElectiveCount = 0;
  const requirementAllocation = buildRequirementAllocation({
    requirements: mapping?.requirements || [],
    existingAssignments: mapping?.assignments || [],
    plan,
    policyBundle,
    catalogApplicability: plan?.catalogApplicability || context?.catalogApplicability || null
  });
  const authoritativeContext = context || (student?.planCreationDate ? resolvePlanningContext(student) : null);
  const authoritativeSlotsById = new Map(
    planSlotsFor(student, authoritativeContext, mapping, [], policyBundle).map(slot => [slot.id, slot])
  );
  errors.push(...planningHorizonErrors(plan, authoritativeContext));

  for (const term of plan?.terms || []) {
    if (isAfterCurrentPlanningTerm(term, context)) {
      for (const code of inProgressCodes) availableCodes.add(code);
    }
    const authoritativeSlot = authoritativeSlotsById.get(term.slotId);
    const capacity = termCapacity({
      ...term,
      termKey: authoritativeSlot?.termKey || term.termKey,
      reservedCourseUnits: authoritativeSlot?.reservedCourseUnits ?? 0,
      termLoadEvidence: authoritativeSlot?.termLoadEvidence || null
    }, plan?.planningMode);
    const economicsCount = (term.courses || []).filter(course => isEconomicCourse(course.course)).length;
    if (plannedCourseUnits(term.courses) > capacity.total) {
      errors.push(`${term.term} exceeds the total course limit.`);
      errorCodes.push("TOTAL_COURSE_LIMIT_EXCEEDED");
    }
    if (economicsCount > capacity.economics) {
      errors.push(`${term.term} exceeds the Economics course limit.`);
      errorCodes.push("ECONOMICS_COURSE_LIMIT_EXCEEDED");
    }
    if (economicsCount > 2) {
      const load = termLoadCapacity(policyBundle, { ...term, termKey: authoritativeSlot?.termKey || term.termKey,
        termLoadEvidence: authoritativeSlot?.termLoadEvidence || term.termLoadEvidence });
      const modeledUnits = plannedCourseUnits(term.courses)
        + Math.max(0, Number(authoritativeSlot?.reservedCourseUnits ?? term.reservedCourseUnits ?? 0));
      const loadKey = modeledUnits <= load.normalCourseUnits
        ? "termLoad.ECONOMICS_LOAD_ABOVE_PREFERENCE"
        : load.overloadApproved ? "termLoad.economicsLoadWithOverload" : "termLoad.economicsLoadAboveNormal";
      warnings.push(displayMessage(policyBundle.messages, loadKey, { term: studentTermLabel(term.term), economicsCount }));
    }
    if (authoritativeSlot?.newCoursesAllowed === false
      && (term.courses || []).some(course => course.fixedInProgress !== true)) {
      const error = `${term.term} is marked as already set and cannot receive new planner-assigned courses.`;
      errors.push(error);
      integrityErrors.push(error);
    }

    const termCodes = new Set();
    const termMeetingOfferings = [];
    const isVerifiedScheduleYear = normalizedAcademicYear(term.academicYear)
      === normalizedAcademicYear(normalizedSchedule?.academicYear);
    for (const course of term.courses || []) {
      if (course.fixedInProgress === true) {
        const code = course.course;
        if (!authoritativeSlot?.isCurrentTerm || !inProgressCodes.has(code)) {
          const error = `${code || "A fixed current course"} is not valid Taking now occupancy for ${term.term}.`;
          errors.push(error);
          integrityErrors.push(error);
        }
        if (seenFixedInProgress.has(code)) {
          const error = `${code} is duplicated in fixed Taking now occupancy.`;
          errors.push(error);
          integrityErrors.push(error);
        }
        seenFixedInProgress.add(code);
        termCodes.add(code);
        continue;
      }
      const extraError = extraCourseError(course, policyBundle);
      if (extraError) errors.push(extraError);
      const supportingRequirementId = SUPPORTING_REQUIREMENT_PLACEHOLDERS.get(course.course);
      if (supportingRequirementId) {
        const requirement = requirementsById.get(course.requirementId);
        if (requirement?.id !== supportingRequirementId || course.source !== "requirement-placeholder") {
          errors.push(`${course.course} may satisfy only the ${supportingRequirementId} requirement slot.`);
        }
        const requiredOptions = requirement?.options || [];
        if (!Array.isArray(course.options) || !requiredOptions.every(option => course.options.includes(option))) {
          errors.push(`${course.course} must list every valid ${supportingRequirementId} option.`);
        }
        if (course.offeringStatus !== "schedule_confirmation_required") {
          errors.push(`${course.course} must require schedule confirmation.`);
        }
        if (seenRequirements.has(course.requirementId)) errors.push(`${requirementLabel(course.requirementId)} is assigned more than once.`);
        seenRequirements.add(course.requirementId);
        termCodes.add(course.course);
        warnings.push(course.course === STATISTICS_REQUIREMENT
          ? `Schedule confirmation required for ${term.term}: confirm whether ${STATISTICS_OPTIONS.join(", ")} is actually offered without a time conflict.`
          : `Schedule confirmation required for ${course.course} in ${term.term}: confirm a valid option without a time conflict.`);
        continue;
      }
      if (course.course === "ECO elective") {
        const electiveRequirement = course.extra === true ? {kind:"elective"} : requirementsById.get(course.requirementId);
        if (!electiveRequirement || electiveRequirement.kind !== "elective") {
          errors.push(`ECO elective is not valid for requirement ${course.requirementId || "unknown"}.`);
        }
        const validGenericPlacement = (course.source === "future-placeholder" && term.isPlaceholder)
          || (course.source === "projected-offering" && !term.isPlaceholder);
        if (!validGenericPlacement) {
          errors.push("An unverified ECO elective must remain a clearly projected or Term to be confirmed placement.");
        }
        if (isVerifiedScheduleYear) {
          errors.push("A generic ECO elective placeholder cannot be used in an academic year with a verified schedule.");
        }
        if (hasAssigned100LevelElective && course.minimumLevel !== electivePlaceholderMinimumLevel(policyBundle)) {
          errors.push("After one 100-level ECO elective is used, every remaining ECO elective must be restricted to the 200 level or above.");
        }
        if (seenRequirements.has(course.requirementId)) errors.push(`${requirementLabel(course.requirementId)} is assigned more than once.`);
        seenRequirements.add(course.requirementId);
        continue;
      }
      const code = course.course;
      const requirement = course.extra === true ? {kind:"extra"} : requirementsById.get(course.requirementId);
      if (!requirement) errors.push(`${code} is not a valid course for requirement ${course.requirementId || "unknown"}.`);
      if (requirement?.kind === "elective" && is100LevelEconomicsCourse(code)) {
        planned100LevelElectiveCount += 1;
        if (assigned100LevelElectives(mapping).length + planned100LevelElectiveCount > electiveMaximum100(policyBundle)) {
          errors.push(`The plan exceeds the ${electiveMaximum100(policyBundle) === 1 ? "one" : electiveMaximum100(policyBundle)} permitted 100-level Economics elective(s).`);
        }
      }
      if (seenCourses.has(code) || selectedCodes.has(code)) errors.push(`${code} is duplicated or already listed as completed/current.`);
      if (seenRequirements.has(course.requirementId)) errors.push(`${requirementLabel(course.requirementId)} is assigned more than once.`);
      seenCourses.add(code);
      seenRequirements.add(course.requirementId);
      termCodes.add(code);

      const isFuturePlaceholder = course.source === "future-placeholder" && term.isPlaceholder;
      const isProjectedOffering = ["projected-offering", "catalog-statement", "historical-pattern"].includes(course.source);
      const isRecurringCapstone = course.source === "recurring-rule-unconfirmed" && code === "ECO 461";
      const isRequirementPlaceholder = course.source === "requirement-placeholder";
      const verifiedOfferings = scheduleOfferings(normalizedSchedule, term, code);
      const matchingOffering = verifiedOfferings.find(offering => (
        !course.section || offering.section === course.section
      ));
      if (course.source === "verified-offering" && !course.section) {
        errors.push(`${code} must retain its verified section identifier.`);
      }
      if (!isFuturePlaceholder && !isProjectedOffering && !isRecurringCapstone && !isRequirementPlaceholder && !matchingOffering) {
        errors.push(`${code} is not verified in the ${term.academicYear || "scheduled"} ${term.termKey} offering.`);
      }
      if (isRequirementPlaceholder) {
        if (isVerifiedScheduleYear) {
          errors.push(`${code} cannot use a requirement placeholder in an academic year with a verified schedule.`);
        }
        warnings.push(`Schedule confirmation required for ${code} in ${term.term}: the supporting-course schedule has not been verified.`);
      }
      if (isProjectedOffering) {
        if (normalizedAcademicYear(term.academicYear) === normalizedAcademicYear(normalizedSchedule?.academicYear)) {
          errors.push(`${code} cannot use a projected offering in an academic year with a verified schedule.`);
        }
      }
      if (matchingOffering) {
        const scheduleErrors = scheduleIntegrityErrors(course, matchingOffering, term, normalizedSchedule);
        errors.push(...scheduleErrors);
        integrityErrors.push(...scheduleErrors);
        termMeetingOfferings.push(matchingOffering);
        if (!matchingOffering.meeting?.days?.length
          || !Number.isFinite(matchingOffering.meeting?.startMinutes)
          || !Number.isFinite(matchingOffering.meeting?.endMinutes)) {
          warnings.push(`${code}-${matchingOffering.section} does not have complete meeting days and times; confirm conflicts before registration.`);
        }
        if (matchingOffering.availability?.status === "closed") {
          errors.push(`${code}-${matchingOffering.section} is closed in ${term.term}.`);
        } else if (matchingOffering.availability?.status === "waitlisted") {
          warnings.push(`${code}-${matchingOffering.section} is waitlisted; the plan depends on a seat becoming available.`);
        } else if (matchingOffering.availability?.status === "unknown") {
          warnings.push(`${code}-${matchingOffering.section} has unknown current availability.`);
        }
        if (availabilityIsStale(matchingOffering.availability, student.planCreationDate)) {
          warnings.push(`Seat availability for ${code}-${matchingOffering.section} was last checked on ${matchingOffering.availability?.asOf || "an unknown date"}; confirm it before registration.`);
        }
      }
      if (!["verified-offering", "summer-last-resort", "future-placeholder", "projected-offering", "catalog-statement", "historical-pattern", "recurring-rule-unconfirmed", "requirement-placeholder"].includes(course.source)) {
        errors.push(`${code} does not have a verified-offering source.`);
      }
      if (course.source === "future-placeholder" && !term.isPlaceholder) {
        errors.push(`${code} claims an unverified future offering in a specific term.`);
      }
      if (term.isSummer && code !== "ECO 113") errors.push(`${code} is not allowed in a Summer slot.`);
      if (!isSeniorWinterOnly(code, term, student, context, policyBundle)) errors.push(`${code} is not in a valid senior Winter slot.`);
      if (code === "ECO 461" && course.residency !== "hanover") {
        errors.push("ECO 461 must be identified as a Hanover-residency capstone placement.");
      }

    }
    for (let left = 0; left < termMeetingOfferings.length; left += 1) {
      for (let right = left + 1; right < termMeetingOfferings.length; right += 1) {
        if (meetingsConflict(termMeetingOfferings[left], termMeetingOfferings[right])) {
          errors.push(`${termMeetingOfferings[left].course} conflicts with ${termMeetingOfferings[right].course} in ${term.term}.`);
        }
      }
    }
    for (const code of termCodes) availableCodes.add(code);
  }

  if (authoritativeContext?.currentTermPlanningWindow) {
    for (const code of inProgressCodes) {
      if (!seenFixedInProgress.has(code)) {
        const error = `${code} must remain fixed in ${authoritativeContext.currentTermPlanningWindow.displayTerm}.`;
        errors.push(error);
        integrityErrors.push(error);
      }
    }
  }

  const prerequisiteEvaluation = evaluatePlanPrerequisites({
    plan,
    student,
    prerequisites,
    context,
    requireRecordedApprovals: true
  });
  errors.push(...prerequisiteEvaluation.errors);
  warnings.push(...prerequisiteEvaluation.warnings);
  errors.push(...requirementAllocation.errors);
  const distributionValidation = validatePreferredDistribution(plan);
  // The "different number of courses in each year" result stays in distributionValidation; it is not a sentence for the student (owner-approved 2026-11-29).
  warnings.push(...distributionValidation.warnings);

  const remainingRequirementItems = remainingRequirements(mapping);
  for (const item of remainingRequirementItems) {
    if (!seenRequirements.has(item.requirementId)) {
      errors.push(`${item.label || requirementLabel(item.requirementId)} remains unscheduled.`);
    }
  }

  const facts = normalizeStudentFacts(student, policyBundle);
  const policyEvaluation = evaluatePolicyPlan(plan, facts, {
    planningContext: authoritativeContext,
    mapping,
    requirements: mapping?.requirements || [],
    authoritativeSlots: [...authoritativeSlotsById.values()],
    traceId: `plan-${plan?.id || "candidate"}-${policyBundle.contentHash.slice(0, 12)}`
  }, policyBundle);
  const integrityBlocked = enforcePlanIntegrity && integrityErrors.length > 0;
  const notices = [...buildPlanNotices(plan, authoritativeContext, policyEvaluation.catalogApplicability),
    ...(mapping?.advisorNotifications || [])];
  const authoritativeErrors = policyEvaluation.academicallyValid && !integrityBlocked
    ? []
    : integrityBlocked
      ? [...new Set(integrityErrors)]
    : errors.length
      ? [...new Set(errors)]
      : [...new Set(policyEvaluation.decisions
          .filter(decision => ["BLOCK", "UNKNOWN"].includes(decision.status))
          .map(decision => decision.ruleIds.some(id => ["PLANNING-UNPUBLISHED-ELECTIVE-LIMIT", "PLANNING-FUTURE-COURSE-CONFIRMATION"].includes(id))
            ? policyBundle.messages[decision.messageKeys.student] || decision.reasonCode : decision.reasonCode))];
  const creditReviews = creditReviewSummaries(policyEvaluation.reviewFindings, student);
  const creditReviewCodes = new Set(creditReviews.flatMap(item => item.codes));
  const reviewWarnings = [...creditReviews.map(item => item.message), ...policyEvaluation.reviewFindings.filter(decision =>
    !creditReviewCodes.has(decision.subject?.course)).map(decision => (
    studentFacingPlanReviewMessage(decision, { student, policyBundle })
      || `${decision.subject.course || "A recorded class"} needs an advisor review.`
  ))];
  const { latencyMs: _decisionLatencyMs, ...stablePolicyEvaluation } = policyEvaluation;

  const validation = {
    valid: policyEvaluation.academicallyValid && !integrityBlocked,
    approved: policyEvaluation.approvedForAuthority && !integrityBlocked,
    completionStatus: policyEvaluation.completionStatus,
    evidenceStatus: policyEvaluation.evidenceStatus,
    publicationStatus: planPublicationStatus(plan),
    readinessStatus: policyEvaluation.readinessStatus,
    planDisposition: policyEvaluation.planDisposition,
    advisorActionRequired: policyEvaluation.advisorActionRequired,
    advisorActions: policyEvaluation.advisorActions,
    conditions: policyEvaluation.conditions,
    tuitionAdvisories: policyEvaluation.tuitionAdvisories,
    temporalSemantics: policyEvaluation.temporalSemantics,
    catalogApplicability: policyEvaluation.catalogApplicability,
    evidenceFacts: policyEvaluation.evidenceFacts,
    notices,
    studentNotices: notices.filter(notice => notice.audience?.includes("STUDENT")),
    advisorNotifications: notices.filter(notice => notice.audience?.includes("ACADEMIC_ADVISOR")),
    errors: authoritativeErrors,
    // Follow exactly the source selected for authoritativeErrors above. Codes
    // from hidden policy failures must not change advice for string errors.
    errorCodes: policyEvaluation.academicallyValid && !integrityBlocked
      ? []
      : integrityBlocked ? []
      : errors.length ? [...new Set(errorCodes)]
      : [...new Set(policyEvaluation.decisions
          .filter(decision => ["BLOCK", "UNKNOWN"].includes(decision.status))
          .map(decision => decision.reasonCode))],
    warnings: [...new Set([...warnings, ...reviewWarnings, ...policyEvaluation.tuitionAdvisories.map(item => item.message)])],
    requiredApprovals: prerequisiteEvaluation.requiredApprovals,
    reviewFindings: policyEvaluation.reviewFindings,
    checkedCourseCount: seenCourses.size,
    checkedRequirementCount: seenRequirements.size,
    distribution: distributionValidation,
    requirementAllocation: requirementAllocationSummary(requirementAllocation),
    policyDecision: stablePolicyEvaluation,
    policyBundleVersion: policyBundle.bundleVersion,
    policyBundleHash: policyBundle.contentHash,
    degreeRequirementInformation: buildDegreeDesignationInformation({
      student,
      plan,
      planningContext: authoritativeContext
    })
  };
  Object.defineProperty(validation, "policyDecisionLatencyMs", {
    value: policyEvaluation.latencyMs,
    enumerable: false,
    configurable: false,
    writable: false
  });
  return validation;
}
