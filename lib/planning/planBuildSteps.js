// Steps the single-plan builder uses: planning settings, course spreading across years, which plan types
// apply, and turning a search result into a finished, checked plan. Moved out of lib/planning/economics.js (split, 2026-12-04).
import { financeCoursesNeedingPetition } from "../catalog/planning-requirements-note.js";
import { electiveMaximum100 } from "../policy/requirement-choices.js";
import { createPlanRanking } from "./planRanking.js";
import { resolveCatalogApplicability } from "../catalog/applicability.js";
import { loadPlanningFlexibilityPolicy } from "../catalog/policy-releases.js";
import { loadEconomicsPolicyCompatibility, runtimePolicyBundle } from "../policy/compat-normalized.js";
import { annotatePreliminaryScheduleEvidence } from "../policy/preliminary-schedule.js";
import { normalizeStudentCourses } from "../requirements/normalize.js";
import { normalizeEconomicsSchedule } from "./scheduleProvider.js";
import { buildPrerequisiteStatusNotices } from "./prerequisiteEvaluator.js";
import { annotateEconomicsMoveDestinations } from "./termSolver.js";
import { buildCapacityAwareDistribution, plannerTrackedTermLoad, plannerTrackedYearLoads, termShapePenalty } from "./distribution.js";
import { SCHEDULE_PROVENANCE, courseScheduleProvenance } from "./notices.js";
import { MATH_OPTIONS, STATISTICS_OPTIONS, isEconomicCourse } from "./economicsBasics.js";
import { validateGeneratedPlan } from "./planValidation.js";
import { planDifferentiationMetrics, semanticPlanSignature } from "./planComparison.js";
import { FEASIBILITY_STATUS, SEARCH_INCOMPLETE_MESSAGE, buildFeasibilityDetails, classifyFeasibility } from "./searchDiagnostics.js";

const STANDING_INDEX = { freshman: 0, sophomore: 1, junior: 2, senior: 3 };

const STANDING_ORDER = ["freshman", "sophomore", "junior", "senior"];

const FINANCE_PLANNING_PREFERENCE = loadPlanningFlexibilityPolicy().policy.financePlanningPreference;

export const ECONOMICS_LOAD_PREFERENCE = loadPlanningFlexibilityPolicy().policy.economicsLoadPlanningPreference;

const CAPSTONE_CONCURRENCY_PREFERENCE = loadPlanningFlexibilityPolicy().policy.capstoneConcurrencyPlanningPreference;

export const ONLY_REMAINING_CAPSTONE_PLACEMENT = loadPlanningFlexibilityPolicy().policy.onlyRemainingCapstonePlacement;

export const { compareStrategyCandidates, compareEconomicsPlans, planSafetyMetrics, strategyScore } = createPlanRanking({
  MATH_OPTIONS,
  STATISTICS_OPTIONS,
  ECONOMICS_LOAD_PREFERENCE,
  CAPSTONE_CONCURRENCY_PREFERENCE,
  loadPlanningFlexibilityPolicy,
  plannerTrackedYearLoads,
  plannerTrackedTermLoad,
  termShapePenalty,
  completedCourseSet,
  financePreferenceRank,
  financeCoursesNeedingPetition,
  isEconomicCourse,
  capstoneYearIndex,
  semanticPlanSignature
});

function catalogYearFromBundle(policyBundle) {
  const match = String(policyBundle?.bundleVersion || "").match(/(\d{4}-\d{4})/);
  return match?.[1] || null;
}

export function withCatalogApplicability(context, student, policyBundle, supplied = null) {
  const release = catalogYearFromBundle(policyBundle);
  return {
    ...context,
    catalogApplicability: supplied || context?.catalogApplicability || resolveCatalogApplicability({
      majorDeclarationCatalogYear: context?.majorDeclarationCatalogYear || student?.majorDeclarationCatalogYear,
      entryCatalogYear: context?.entryCatalogYear,
      currentCatalogYear: context?.currentCatalogYear,
      availableCatalogYears: release ? [release] : [],
      sourceRefs: [policyBundle?.releaseRefs?.catalog, release ? `POLICY-RELEASE#${release}` : null].filter(Boolean)
    })
  };
}

export function plannerTrackedYearLoad(plan, yearIndex = 0) {
  return plannerTrackedYearLoads(plan)[yearIndex] || 0;
}

export function buildDistribution(total, context, variant, slots = [], strategyBaseline = null) {
  if (!context) {
    return {
      strategy: variant.strategy,
      targetYearCounts: [total],
      targetYears: [{ yearIndex: 0, standing: "senior", targetCount: total }],
      targetTermCounts: Object.fromEntries(slots.map(slot => [slot.id, Math.ceil(total / Math.max(1, slots.length))]))
    };
  }

  const balancedFirstYearTarget = strategyBaseline?.distribution?.targetYearCounts?.[
    Number(variant.eligibility?.firstPlannedYearIndex || 0)
  ] ?? (strategyBaseline ? plannerTrackedYearLoad(strategyBaseline, 0) : null);
  const distribution = buildCapacityAwareDistribution({
    unresolvedCount: total,
    yearCount: context.remainingYears,
    slots,
    strategy: variant.strategy,
    balancedFirstYearTarget,
    preferences: variant.rankingPreferences
  });
  return {
    ...distribution,
    ...(strategyBaseline ? {
      baselineStrategyId: strategyBaseline.id,
      baselineFirstYearTrackedLoad: plannerTrackedYearLoad(strategyBaseline, 0)
    } : {}),
    targetYears: distribution.targetYears.map(item => ({
      ...item,
      standing: context.isTransferStudent
        ? STANDING_ORDER[Math.max(0, 4 - (context.remainingYears - item.yearIndex))]
        : STANDING_ORDER[Math.min(3, STANDING_INDEX[context.effectiveStanding] + item.yearIndex)]
    }))
  };
}

export function canonicalPlanningRuleSummaries(bundle = runtimePolicyBundle()) {
  const constraints = loadEconomicsPolicyCompatibility().planningConstraints;
  const elective = bundle.indexes.byRuleId["REQ-ECO-ELECTIVES"];
  const statistics = bundle.indexes.byRuleId["PREREQ-ECO-461"];
  return [
    ...constraints.hardRules,
    ...constraints.advisingPreferences,
    ...Object.values(constraints.offeringPatterns),
    `${elective.effect.slotCount} distinct Economics elective slots are required; at most ${electiveMaximum100(bundle)} may use a 100-level course.`,
    `${statistics.effect.oneOfGroups[0].join(" / ")} must be completed before ${statistics.condition.course}.`
  ];
}

export function planSignature(plan) {
  return JSON.stringify({
    graduationTerm: plan?.planningContext?.expectedGraduationTerm || null,
    earlyGraduation: Boolean(plan?.planningContext?.earlyGraduation),
    status: plan?.feasibilityStatus || null,
    verification: plan?.feasibility?.verification || null,
    enrollmentConditions: [...(plan?.feasibility?.enrollmentConditions || [])]
      .sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right))),
    terms: (plan?.terms || []).map(term => ({
      slot: term.slotId || term.term,
      courses: (term.courses || []).map(course => ({
        requirementId: course.requirementId || null,
        course: course.course,
        section: course.section || null,
        source: course.source || null,
        offeringStatus: course.offeringStatus || null,
        verificationStatus: course.verificationStatus || null,
        availability: course.availability || null,
        meeting: course.meeting || null,
        selectedOptionId: course.selectedOptionId || null,
        approvals: (Array.isArray(course.approvalRequired) ? course.approvalRequired : [])
          .map(item => `${item.reason}:${item.prerequisite}:${item.type}:${item.sourceRef || ""}`)
          .sort()
      })).sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right)))
    }))
  });
}

function applyDecisionContracts(plan, policyBundle = runtimePolicyBundle()) {
  annotateEconomicsMoveDestinations(plan, policyBundle);
  const validation = plan?.validation;
  if (!validation) return plan;
  annotatePreliminaryScheduleEvidence(plan, policyBundle);
  for (const term of plan.terms || []) {
    for (const course of term.courses || []) {
      const provenance = courseScheduleProvenance(course);
      course.scheduleProvenance = provenance;
      course.publicationStatus = provenance;
    }
    term.publicationStatus = term.publicationStatus === SCHEDULE_PROVENANCE.PLANNING_PROJECTION
      || (term.courses || []).some(course => course.scheduleProvenance === SCHEDULE_PROVENANCE.PLANNING_PROJECTION)
      ? SCHEDULE_PROVENANCE.PLANNING_PROJECTION
      : SCHEDULE_PROVENANCE.PUBLISHED_SCHEDULE;
  }
  plan.readinessStatus = validation.readinessStatus;
  plan.planDisposition = validation.planDisposition;
  plan.advisorActionRequired = validation.advisorActionRequired;
  plan.advisorActions = validation.advisorActions;
  plan.conditions = validation.conditions;
  plan.temporalSemantics = validation.temporalSemantics;
  plan.catalogApplicability = validation.catalogApplicability;
  plan.publicationStatus = validation.publicationStatus;
  plan.notices = validation.notices;
  plan.studentNotices = validation.studentNotices;
  plan.advisorNotifications = validation.advisorNotifications;
  plan.degreeRequirementInformation = validation.degreeRequirementInformation;
  return plan;
}

export function diagnosticsNow() {
  return typeof globalThis.performance?.now === "function"
    ? globalThis.performance.now()
    : Date.now();
}

export const CANDIDATE_POOL_LIMIT = 12;

export const PREFERRED_SEARCH_BUDGET_SHARE = 0.1;

export const NORMAL_RELAXED_RESCUE_BUDGET_SHARE = 0.4;

export const FINAL_VALIDATOR_RESCUE_BUDGET_SHARE = 0.1;

export function completedCourseSet(student = {}) {
    return new Set(normalizeStudentCourses(student.courses)
      .filter(course => ["completed", "transfer", "in_progress"].includes(course.status))
    .map(course => course.code));
}

export function exploreFirstRequirementPriority(student = {}, planVariant, context) {
  if (planVariant?.strategy !== "explore-first") return null;
  const standing = context?.effectiveStanding || String(student.academicStanding || "").toLowerCase();
  const completed = completedCourseSet(student);
  const priority = new Map([
    ["eco-113", 1], ["eco-114", 1], ["cognate", 1], ["statistics", 2],
    ["eco-213", 3], ["eco-214", 3], ["finance", 3],
    ["eco-elective-1", 4], ["eco-elective-2", 4], ["eco-elective-3", 4], ["eco-elective-4", 4],
    ["eco-461", 5]
  ]);
  const rank = ids => ids.forEach(([id, value]) => priority.set(id, value));
  if (standing === "freshman") {
    rank([["eco-113", 1], ["eco-114", 1], ["cognate", 2], ["statistics", 2], ["eco-213", 3], ["eco-214", 3], ["finance", 7], ["eco-461", 9]]);
    return priority;
  }
  if (standing !== "sophomore") return null;

  const has113 = completed.has("ECO 113");
  const has114 = completed.has("ECO 114");
  const hasMath = MATH_OPTIONS.some(code => completed.has(code));
  if (has113 && !has114 && hasMath) {
    rank([["eco-114", 1], ["eco-213", 2], ["statistics", 3], ["eco-214", 4], ["finance", 5], ["eco-461", 7]]);
    return priority;
  }
  if (has114 && !has113 && hasMath) {
    rank([["eco-113", 1], ["eco-214", 2], ["statistics", 3], ["eco-213", 4], ["finance", 5], ["eco-461", 7]]);
    return priority;
  }
  const missingIntroductions = [
    ...(!has113 ? ["eco-113"] : []),
    ...(!has114 ? ["eco-114"] : [])
  ];
  const linkedIntermediate = has113 && !has114 ? "eco-213" : has114 && !has113 ? "eco-214" : null;
  rank([
    ["cognate", 1],
    ...missingIntroductions.map((id, index) => [id, index + 2]),
    ...(linkedIntermediate ? [[linkedIntermediate, 4]] : []),
    ["statistics", 5], ["finance", 6], ["eco-461", 8]
  ]);
  return priority;
}

export function assessStrategyEligibility(candidate, planVariant, strategyBaseline) {
  if (planVariant?.strategy !== "explore-first") return { eligible: true, reason: null };
  if (!strategyBaseline?.validation?.valid) {
    return { eligible: false, reason: "EXPLORE_BASELINE_UNAVAILABLE" };
  }
  const expectedGraduationTerm = candidate?.planningContext?.expectedGraduationTerm || null;
  const baselineGraduationTerm = strategyBaseline?.planningContext?.expectedGraduationTerm || null;
  if (expectedGraduationTerm !== baselineGraduationTerm) {
    return { eligible: false, reason: "EXPLORE_GRADUATION_TERM_MISMATCH" };
  }
  const firstYearIndex = Number(planVariant.eligibility?.firstPlannedYearIndex || 0);
  const baselineFirstYearLoad = plannerTrackedYearLoad(strategyBaseline, firstYearIndex);
  const candidateFirstYearLoad = plannerTrackedYearLoad(candidate, firstYearIndex);
  if (planVariant.eligibility?.requiresStrictlyLighterFirstPlannedYear
    && candidateFirstYearLoad >= baselineFirstYearLoad) {
    return {
      eligible: false,
      reason: "EXPLORE_NOT_LIGHTER_THAN_BALANCED",
      baselineFirstYearLoad,
      candidateFirstYearLoad
    };
  }
  if (planVariant.eligibility?.requiresMaterialDifference
    && semanticPlanSignature(candidate) === semanticPlanSignature(strategyBaseline)) {
    return { eligible: false, reason: "EXPLORE_NOT_MATERIALLY_DISTINCT" };
  }
  return { eligible: true, reason: null, baselineFirstYearLoad, candidateFirstYearLoad };
}

export function capstoneYearIndex(plan) {
  const term = (plan?.terms || []).find(item => (
    (item.courses || []).some(course => course.course === "ECO 461")
  ));
  return Number.isInteger(Number(term?.yearIndex)) ? Number(term.yearIndex) : Number.MAX_SAFE_INTEGER;
}

export function financePreferenceRank(plan, student) {
    const preference = FINANCE_PLANNING_PREFERENCE;
    if (!preference) return 0;
    const history = completedCourseSet(student);
    if ([preference.preferredCourse, preference.fallbackCourse].some(code => history.has(code))) return 0;
    return (plan?.terms || []).some(term => (term.courses || []).some(course => (
      course.requirementId === "finance"
        && course.course === preference.preferredCourse
        && course.source === "verified-offering"
    ))) ? 0 : 1;
  }

export function offsetSolutionDiscovery(result, nodeOffset = 0, timeOffsetMs = 0) {
  const solutions = (result.solutions || []).map(solution => ({
    ...solution,
    foundAtNode: Number(nodeOffset || 0) + Number(solution.foundAtNode || 0),
    foundAtMs: Number(timeOffsetMs || 0) + Number(solution.foundAtMs || 0)
  }));
  return {
    ...result,
    solutions
  };
}

export function materializeSolverCandidate(basePlan, solutionEntry, {
  student,
  mapping,
  schedule,
  prerequisites,
  context,
  policyBundle = runtimePolicyBundle()
}) {
  const terms = solutionEntry.plan.terms;
  const targetYearCounts = basePlan.distribution?.targetYearCounts || [];
  const targetTermCounts = basePlan.distribution?.targetTermCounts || {};
  const actualYearCounts = targetYearCounts.map((targetCount, yearIndex) => ({
    yearIndex,
    targetCount,
    actualCount: terms
      .filter(term => term.yearIndex === yearIndex)
      .reduce((sum, term) => sum + term.courses.length, 0)
  }));
  const actualTermCounts = Object.fromEntries(Object.keys(targetTermCounts).map(slotId => [
    slotId,
    {
      targetCount: targetTermCounts[slotId],
      actualCount: terms.find(term => term.slotId === slotId)?.courses.length || 0
    }
  ]));
  const advisorChecks = [
    ...terms.flatMap(term => term.courses.flatMap(course => (
      course.approvalRequired || []
    ).map(approval => ({ course: course.course, term: term.term, reason: approval.message })))),
    ...(basePlan.search?.failure === "SEARCH_INCOMPLETE" ? [{
      course: "Plan search",
      term: null,
      reason: SEARCH_INCOMPLETE_MESSAGE
    }] : [])
  ];
  const summerFallbacks = terms.flatMap(term => term.courses
    .filter(course => course.source === "summer-last-resort")
    .map(course => ({
      course: course.course,
      term: term.term,
      reason: "Regular-term placement was not sufficient under the current prerequisites and schedule."
    })));
  const plan = {
    ...basePlan,
    terms,
    unscheduled: [],
    advisorChecks,
    summerFallbacks,
    solverMetrics: solutionEntry.metrics,
    distribution: {
      ...basePlan.distribution,
      actualYearCounts,
      actualTermCounts
    }
  };
  plan.searchDiscovery = { foundAtNode: solutionEntry.foundAtNode ?? null };
  Object.defineProperty(plan.searchDiscovery, "foundAtMs", {
    value: solutionEntry.foundAtMs ?? null,
    enumerable: false,
    configurable: true
  });
  return finishGeneratedPlan(plan, {
    student, mapping, schedule, prerequisites, context, policyBundle, advisorChecks,
    reachedSearchLimit: plan.search?.terminationReason === "NODE_LIMIT" && plan.search?.solutionFound,
    scheduleVerifiedOn: normalizeEconomicsSchedule(schedule)?.provider?.verifiedOn || null
  });
}

// The last steps every generated plan goes through (initial plan and alternative
// candidates alike): validation, decisions, warnings, student messages, feasibility.
export function finishGeneratedPlan(plan, { student, mapping, schedule, prerequisites, context, policyBundle, advisorChecks, reachedSearchLimit, scheduleVerifiedOn }) {
  plan.validation = validateGeneratedPlan(plan, { student, mapping, schedule, prerequisites, context, policyBundle });
  applyDecisionContracts(plan, policyBundle);
  plan.requirementAllocation = plan.validation.requirementAllocation;
  if (reachedSearchLimit) {
    plan.validation.warnings.push("The solver found this valid plan but did not exhaust every possible alternative before reaching its safety limit.");
  }
  plan.feasibilityStatus = classifyFeasibility(plan, student);
  plan.prerequisiteNotices = buildPrerequisiteStatusNotices({plan, student, prerequisites});
  plan.warnings = [...new Set([
    ...plan.validation.warnings
  ])];
  plan.studentMessages = [...new Set([
    ...plan.warnings,
    ...advisorChecks.map(item => item.reason).filter(Boolean),
    ...(plan.studentNotices || []).map(notice => notice.message),
    ...plan.prerequisiteNotices.map(notice => notice.message),
    ...plan.terms.flatMap(term => term.courses.map(course => course.studentHistoricalOfferingMessage).filter(Boolean)),
    ...(plan.feasibilityStatus === FEASIBILITY_STATUS.SEARCH_INCOMPLETE ? [SEARCH_INCOMPLETE_MESSAGE] : [])
  ].filter(Boolean))];
  plan.feasibility = buildFeasibilityDetails(plan, student, plan.search);
  plan.verification = {
    status: plan.feasibilityStatus,
    scheduleVerifiedOn: scheduleVerifiedOn,
    hasApprovals: plan.feasibility.requiredApprovals.length > 0,
    ...plan.feasibility.verification
  };
  plan.differentiationMetrics = planDifferentiationMetrics(plan, student);
  return plan;
}
