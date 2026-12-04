import { seniorStandingTimingBlockers } from "./completion-blockers.js";
import { financeCoursesNeedingPetition } from "../catalog/planning-requirements-note.js";
import { unmarkedPrerequisites } from "./historical-prerequisites.js";

import { electiveMaximum100 } from "../policy/requirement-choices.js";
import { buildEarlyGraduationContext, buildPlanningSlots, resolvePlanningContext } from "./horizon.js";
import { createPlanRanking } from "./planRanking.js";
import { isPlanningStrategyEligible } from "./strategyEligibility.js";
import { resolveCatalogApplicability } from "../catalog/applicability.js";
import { loadPlanningFlexibilityPolicy } from "../catalog/policy-releases.js";
import { loadEconomicsPolicyCompatibility, runtimeEconomicsSchedule, runtimePolicyBundle } from "../policy/compat-normalized.js";
import { annotatePreliminaryScheduleEvidence } from "../policy/preliminary-schedule.js";
import { displayMessage, studentTermLabel } from "./student-language.js";
import { normalizeStudentCourses } from "../requirements/normalize.js";
import { normalizeEconomicsSchedule } from "./scheduleProvider.js";
import { buildPrerequisiteStatusNotices } from "./prerequisiteEvaluator.js";
import { annotateEconomicsMoveDestinations, solveEconomicsTermPlan, TERM_SOLVER_NODE_LIMIT, TERM_SOLVER_SOLUTION_BUDGET } from "./termSolver.js";
import {
  buildCapacityAwareDistribution,
  plannerTrackedTermLoad,
  plannerTrackedYearLoads,
  termShapePenalty
} from "./distribution.js";

export { exploreAnnualTargets as explorePreferredYearTargets } from "./distribution.js";
import { courseScheduleProvenance, SCHEDULE_PROVENANCE } from "./notices.js";
import { EARLY_GRADUATION_VARIANT, MATH_OPTIONS, PLAN_VARIANTS, STATISTICS_OPTIONS, annualCourseCounts, distributionDesignLabel, isEconomicCourse, normalizedAcademicYear, planSlotsFor, remainingRequirements } from "./economicsBasics.js";
import { validateGeneratedPlan } from "./planValidation.js";
import { planDifferentiationMetrics, semanticPlanSignature, validatePlanSet } from "./planComparison.js";
import { FEASIBILITY_STATUS, SEARCH_INCOMPLETE_MESSAGE, buildFeasibilityDetails, candidatePoolSummary, classifyFeasibility, combineSearchDiagnostics, roundDiagnosticDuration, solverDiagnostic } from "./searchDiagnostics.js";
import { annotateEconomicsPlanChoices } from "./planChoices.js";

const STANDING_INDEX = { freshman: 0, sophomore: 1, junior: 2, senior: 3 };
const STANDING_ORDER = ["freshman", "sophomore", "junior", "senior"];

const FINANCE_PLANNING_PREFERENCE = loadPlanningFlexibilityPolicy().policy.financePlanningPreference;
const ECONOMICS_LOAD_PREFERENCE = loadPlanningFlexibilityPolicy().policy.economicsLoadPlanningPreference;
const CAPSTONE_CONCURRENCY_PREFERENCE = loadPlanningFlexibilityPolicy().policy.capstoneConcurrencyPlanningPreference;
const ONLY_REMAINING_CAPSTONE_PLACEMENT = loadPlanningFlexibilityPolicy().policy.onlyRemainingCapstonePlacement;

const { compareStrategyCandidates, compareEconomicsPlans, planSafetyMetrics, strategyScore } = createPlanRanking({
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
export { compareEconomicsPlans };


function catalogYearFromBundle(policyBundle) {
  const match = String(policyBundle?.bundleVersion || "").match(/(\d{4}-\d{4})/);
  return match?.[1] || null;
}

function withCatalogApplicability(context, student, policyBundle, supplied = null) {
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


function plannerTrackedYearLoad(plan, yearIndex = 0) {
  return plannerTrackedYearLoads(plan)[yearIndex] || 0;
}

function buildDistribution(total, context, variant, slots = [], strategyBaseline = null) {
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


function canonicalPlanningRuleSummaries(bundle = runtimePolicyBundle()) {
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


function uniquePlanningGaps(items = [], requirements = []) {
  const byKey = new Map();
  const requirementsById = new Map(requirements.map(item => [item.id, item]));
  const assignmentReason = "The required courses do not fit in the terms in your plan.";
  const hasGroupedAssignment = items.some(item => item?.reason === assignmentReason);
  for (const item of items) {
    const normalized = typeof item === "string"
      ? { code: "PLAN_VALIDATION", message: item }
      : item;
    if (hasGroupedAssignment && typeof item === "string" && / remains unscheduled\.$/.test(item)) continue;
    if (normalized.reason === assignmentReason) {
      const target = normalized.targetTerm || "your graduation target";
      if (normalized.individuallyBlocked === false) {
        byKey.set(`${normalized.requirementId}:${target}`, { ...normalized, studentVisible: false });
        continue;
      }
      const key = `NO_COMPLETE_ASSIGNMENT:${target}`;
      const grouped = byKey.get(key) || { code: "NO_COMPLETE_ASSIGNMENT", targetTerm: target, requirementIds: [], message: assignmentReason };
      if (!grouped.requirementIds.includes(normalized.requirementId)) grouped.requirementIds.push(normalized.requirementId);
      const electives = grouped.requirementIds.filter(id => /^eco-elective-\d+$/.test(id));
      const names = grouped.requirementIds.filter(id => !/^eco-elective-\d+$/.test(id)).map(id => {
        const requirement = requirementsById.get(id);
        const options = requirement?.options || [];
        const family = ({ cognate: "Math", statistics: "Statistics", finance: "Finance" })[id];
        return family && options.length ? `${family} (${options.join(" or ")})` : requirement?.label || id;
      });
      if (electives.length) names.push(`${electives.length} Economics elective${electives.length === 1 ? "" : "s"}`);
      grouped.message = `These requirements did not fit by ${studentTermLabel(target)}: ${names.join(", ")}.`;
      byKey.set(key, grouped);
      continue;
    }
    const key = `${normalized.requirementId || normalized.code || ""}:${normalized.course || ""}:${normalized.reason || normalized.message || ""}`;
    byKey.set(key, normalized);
  }
  const gaps = [...byKey.values()];
  return gaps.some(item => item.code === "NO_COMPLETE_ASSIGNMENT")
    ? gaps.filter(item => item.code !== "FEWER_THAN_EXPECTED_VALID_PLANS")
    : gaps;
}

function planSignature(plan) {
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


function diagnosticsNow() {
  return typeof globalThis.performance?.now === "function"
    ? globalThis.performance.now()
    : Date.now();
}


const CANDIDATE_POOL_LIMIT = 12;
const PREFERRED_SEARCH_BUDGET_SHARE = 0.1;
const NORMAL_RELAXED_RESCUE_BUDGET_SHARE = 0.4;
const FINAL_VALIDATOR_RESCUE_BUDGET_SHARE = 0.1;

function completedCourseSet(student = {}) {
    return new Set(normalizeStudentCourses(student.courses)
      .filter(course => ["completed", "transfer", "in_progress"].includes(course.status))
    .map(course => course.code));
}

function exploreFirstRequirementPriority(student = {}, planVariant, context) {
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

function assessStrategyEligibility(candidate, planVariant, strategyBaseline) {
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

function capstoneYearIndex(plan) {
  const term = (plan?.terms || []).find(item => (
    (item.courses || []).some(course => course.course === "ECO 461")
  ));
  return Number.isInteger(Number(term?.yearIndex)) ? Number(term.yearIndex) : Number.MAX_SAFE_INTEGER;
}

function financePreferenceRank(plan, student) {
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

function offsetSolutionDiscovery(result, nodeOffset = 0, timeOffsetMs = 0) {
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


function materializeSolverCandidate(basePlan, solutionEntry, {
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
function finishGeneratedPlan(plan, { student, mapping, schedule, prerequisites, context, policyBundle, advisorChecks, reachedSearchLimit, scheduleVerifiedOn }) {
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



/**
 * Rebuild planning controls by simulating each available edit through the same
 * edit function, complete validator, and plan-set check used by the API.
 */

export function buildEconomicsTermPlan({
  student = {},
  mapping,
  schedule: _schedule,
  prerequisites = {},
  courseCatalog = [],
  planningContext = null,
  planVariant = PLAN_VARIANTS[0],
  allowConcurrentMath = false,
  planningMode = "standard",
  nodeLimit = TERM_SOLVER_NODE_LIMIT,
  candidateLimit = CANDIDATE_POOL_LIMIT,
  solutionBudget = TERM_SOLVER_SOLUTION_BUDGET,
  strategyBaseline = null,
  metricsDiagnostics = null,
  diagnosticContext = null,
  policyBundle = runtimePolicyBundle()
}) {
  const baseContext = planningContext || (student.planCreationDate ? resolvePlanningContext(student) : null);
  const context = baseContext ? withCatalogApplicability(baseContext, student, policyBundle) : null;
  if (context?.isTransferStudent && !context.transferValidation.valid) return null;
  const effectiveStrategyBaseline = planVariant.strategy === "explore-first" && !strategyBaseline
    ? buildEconomicsTermPlan({
        student,
        mapping,
        schedule: _schedule,
        prerequisites,
        courseCatalog,
        planningContext: context,
        planVariant: PLAN_VARIANTS.find(variant => variant.strategy === planVariant.eligibility?.baselineStrategyId),
        allowConcurrentMath,
        planningMode,
        nodeLimit,
        candidateLimit,
        solutionBudget,
        policyBundle
      })
    : strategyBaseline;
  const normalizedSchedule = normalizeEconomicsSchedule(runtimeEconomicsSchedule());
  const slots = planSlotsFor(student, context, mapping, courseCatalog, policyBundle).map(slot => ({
    ...slot,
    academicYear: slot.academicYear || normalizedAcademicYear(normalizedSchedule?.academicYear)
  }));
  const unresolvedItems = remainingRequirements(mapping);
  const distribution = buildDistribution(unresolvedItems.length, context, planVariant, slots, effectiveStrategyBaseline);
  const requirementPriority = exploreFirstRequirementPriority(student, planVariant, context);
  const searchLimit = Math.max(1, Number(nodeLimit) || TERM_SOLVER_NODE_LIMIT);
  const preferredSearchLimit = Math.max(1, Math.min(
    searchLimit,
    Math.floor(searchLimit * PREFERRED_SEARCH_BUDGET_SHARE)
  ));
  const solverSolutionBudget = Math.max(1, Math.min(
    TERM_SOLVER_SOLUTION_BUDGET,
    Number(solutionBudget) || TERM_SOLVER_SOLUTION_BUDGET
  ));
  const runSearch = (stage, input) => {
    const startedAt = diagnosticsNow();
    const result = solveEconomicsTermPlan(input);
    Object.defineProperty(result.search, "durationMs", {
      value: roundDiagnosticDuration(diagnosticsNow() - startedAt),
      enumerable: false,
      configurable: true
    });
    if (metricsDiagnostics?.searchAttempts) {
      metricsDiagnostics.searchAttempts.push(solverDiagnostic(result, {
        ...(diagnosticContext || {}),
        strategyId: planVariant.id,
        strategyLabel: planVariant.label,
        strategy: planVariant.strategy,
        planningMode,
        allowConcurrentMath,
        approvalMode: allowConcurrentMath ? "DOCUMENTED_CONCURRENCY_ALLOWED" : "STRICT_PREREQUISITES",
        concurrencyMode: allowConcurrentMath ? "ALLOW_APPROVED_CONCURRENCY" : "NO_CONCURRENCY",
        innerSearchStage: stage
      }, diagnosticsNow() - startedAt));
    }
    return result;
  };
  const loadPreferenceSearch = ECONOMICS_LOAD_PREFERENCE?.aboveMaximumOnlyWhenNoValidPlanWithinPreferenceMeetsTarget
    ? runSearch("economics-load-preference", {
        student,
        mapping,
        schedule: normalizedSchedule,
        prerequisites,
        courseCatalog,
        slots,
        context,
        distribution,
        planVariant,
        planningMode,
        allowConcurrentMath,
        policyBundle,
        requireAnnualCoverage: false,
        requireTargetDistribution: false,
        preferredEconomicsCourseLimit: Number(ECONOMICS_LOAD_PREFERENCE.preferredMaximumPerTerm || 2),
        nodeLimit: searchLimit,
        solutionBudget: solverSolutionBudget,
        ...(requirementPriority ? { requirementPriority, prioritizeEarlyRequirements: true } : {})
      }) : null;
  const completedBeforePlan = completedCourseSet(student);
  const onlyReadyCapstoneRemains = ONLY_REMAINING_CAPSTONE_PLACEMENT?.earliestEligibleWinter
    && context?.effectiveStanding === "senior"
    && unresolvedItems.length === 1
    && unresolvedItems[0].requirementId === "eco-461"
    && ["ECO 213", "ECO 214"].every(code => completedBeforePlan.has(code))
    && ["ECO 257", "MAT 217", "PSY 217"].some(code => completedBeforePlan.has(code));
  const distributionSearch = !onlyReadyCapstoneRemains || !loadPreferenceSearch?.solution ? runSearch("preferred-distribution", {
    student,
    mapping,
    schedule: normalizedSchedule,
    prerequisites,
    courseCatalog,
    slots,
    context,
    distribution,
    planVariant,
    planningMode,
    allowConcurrentMath,
    policyBundle,
    requireAnnualCoverage: true,
    requireTargetDistribution: true,
    nodeLimit: preferredSearchLimit,
    solutionBudget: solverSolutionBudget,
    ...(requirementPriority ? { requirementPriority, prioritizeEarlyRequirements: true } : {})
  }) : null;
  const withinEconomicsPreference = entry => (entry.plan.terms || []).every(term =>
    (term.courses || []).filter(course => isEconomicCourse(course.course)).length
      <= Number(ECONOMICS_LOAD_PREFERENCE?.preferredMaximumPerTerm || 2));
  const preferredSolutions = (distributionSearch?.solutions || []).filter(withinEconomicsPreference);
  const loadHasPreferredFinance = (loadPreferenceSearch?.solutions || []).some(item =>
    financePreferenceRank(item.plan, student) === 0);
  // owner-eco321-petition-2026-11-26: when every on-target plan uses a finance course this student's
  // catalog accepts only by petition, and a plan with a confirmed ECO 321 exists, let the ranking
  // compare them (ECO 321 then comes before yearly fit).
  const petitionCourses = financeCoursesNeedingPetition(context || {});
  const onTargetNeedsPetition = petitionCourses.size > 0 && preferredSolutions.length > 0
    && preferredSolutions.every(item => financePreferenceRank(item.plan, student) !== 0
      && (item.plan.terms || []).some(term => (term.courses || []).some(course =>
        course.requirementId === "finance" && petitionCourses.has(course.course))));
  const financeBeforeYearlyFit = planVariant.strategy === "one-year-early" || onTargetNeedsPetition;
  const preferredSearch = loadPreferenceSearch?.solution
    ? preferredSolutions.length && (!financeBeforeYearlyFit || !loadHasPreferredFinance)
      ? { ...distributionSearch, solution: preferredSolutions[0].plan, solutions: preferredSolutions }
      : loadPreferenceSearch
    : distributionSearch;
  let selectedSearch = preferredSearch;
  let preferredDistributionException = null;
  let annualDistributionException = null;
  if (!preferredSearch.solution) {
    const rescueReason = preferredSearch.search.complete === false
      ? "NORMAL_SEARCH_INCOMPLETE_WITHOUT_INCUMBENT"
      : "NORMAL_SEARCH_ZERO_SOLUTIONS";
    const preferredNodes = Number(preferredSearch.search.nodesVisited || 0);
    const normalRelaxedLimit = Math.max(1, Math.min(
      searchLimit - preferredNodes,
      Math.floor(searchLimit * NORMAL_RELAXED_RESCUE_BUDGET_SHARE)
    ));
    const normalRelaxedRaw = runSearch("soft-preference-rescue", {
      student,
      mapping,
      schedule: normalizedSchedule,
      prerequisites,
      courseCatalog,
      slots,
      context,
      distribution,
      planVariant,
      planningMode,
      allowConcurrentMath,
      policyBundle,
      requireAnnualCoverage: false,
      requireTargetDistribution: false,
      nodeLimit: normalRelaxedLimit,
      solutionBudget: solverSolutionBudget,
      searchStrategy: "normal",
      ...(requirementPriority ? { requirementPriority, prioritizeEarlyRequirements: true } : {})
    });
    const normalRelaxedSearch = offsetSolutionDiscovery(
      normalRelaxedRaw,
      preferredNodes,
      preferredSearch.search.durationMs
    );
    selectedSearch = {
      ...normalRelaxedSearch,
      search: combineSearchDiagnostics(
        preferredSearch,
        normalRelaxedSearch,
        preferredNodes + normalRelaxedLimit,
        { innerSearchStage: "preferred-distribution", annualCoverageRequired: true, preferredDistributionRequired: true },
        {
          innerSearchStage: "soft-preference-rescue",
          annualCoverageRequired: false,
          preferredDistributionRequired: false,
          rescue: true,
          rescueReason,
          searchStrategy: "normal",
          softConstraintsRelaxed: ["PREFERRED_DISTRIBUTION", "ANNUAL_COVERAGE"]
        }
      )
    };
    if (normalRelaxedSearch.search.complete) {
      selectedSearch.search.complete = true;
      selectedSearch.search.rescueExhaustiveForRelaxedSuperset = true;
    }
    selectedSearch.search.rescueTriggered = true;
    if (!normalRelaxedSearch.solution && normalRelaxedSearch.search.complete === false) {
      const priorNodes = preferredNodes + Number(normalRelaxedSearch.search.nodesVisited || 0);
      const priorDurationMs = Number(preferredSearch.search.durationMs || 0) + Number(normalRelaxedSearch.search.durationMs || 0);
      const rescueLimit = Math.max(1, searchLimit - priorNodes);
      const rescueRaw = runSearch("same-solver-rescue", {
        student,
        mapping,
        schedule: normalizedSchedule,
        prerequisites,
        courseCatalog,
        slots,
        context,
        distribution,
        planVariant,
        planningMode,
        allowConcurrentMath,
        policyBundle,
        requireAnnualCoverage: false,
        requireTargetDistribution: false,
        nodeLimit: rescueLimit,
        solutionBudget: solverSolutionBudget,
        searchStrategy: "rescue",
        ...(requirementPriority ? { requirementPriority, prioritizeEarlyRequirements: true } : {})
      });
      const rescueSearch = offsetSolutionDiscovery(rescueRaw, priorNodes, priorDurationMs);
      selectedSearch = {
        ...rescueSearch,
        search: combineSearchDiagnostics(
          selectedSearch,
          rescueSearch,
          searchLimit,
          {},
          {
            innerSearchStage: "same-solver-rescue",
            annualCoverageRequired: false,
            preferredDistributionRequired: false,
            rescue: true,
            rescueReason,
            searchStrategy: "rescue",
            softConstraintsRelaxed: ["PREFERRED_DISTRIBUTION", "ANNUAL_COVERAGE"]
          }
        )
      };
      if (rescueSearch.search.complete) {
        selectedSearch.search.complete = true;
        selectedSearch.search.rescueExhaustiveForRelaxedSuperset = true;
      }
      selectedSearch.search.rescueTriggered = true;
    }
    if (selectedSearch.solution) {
      const actualYearCounts = annualCourseCounts(selectedSearch.solution, distribution.targetYearCounts);
      const allowedAnnualDistance = distribution.targetYearCounts.reduce((sum, target, yearIndex) => (
        sum + Math.abs(target - actualYearCounts[yearIndex])
      ), 0);
      preferredDistributionException = {
        code: "PREFERRED_DISTRIBUTION_EXCEPTION",
        allowedAnnualDistance,
        targetYearCounts: [...distribution.targetYearCounts],
        actualYearCounts,
        message: preferredSearch.search.complete
          ? `The exact ${distributionDesignLabel(distribution.strategy)} yearly distribution is not feasible under the current prerequisite and offering sequence. This plan uses a validated alternative distribution.`
          : `This validated plan uses an alternative to the preferred ${distributionDesignLabel(distribution.strategy)} yearly distribution because the preference is nonblocking.`
      };
      annualDistributionException = {
        code: "ANNUAL_DISTRIBUTION_EXCEPTION",
        message: "This validated plan uses an alternative to the nonblocking annual-distribution preference."
      };
    }
  }
  if (selectedSearch === loadPreferenceSearch) {
    const actualYearCounts = annualCourseCounts(selectedSearch.solution, distribution.targetYearCounts);
    const allowedAnnualDistance = distribution.targetYearCounts.reduce((sum, target, yearIndex) => (
      sum + Math.abs(target - actualYearCounts[yearIndex])
    ), 0);
    if (allowedAnnualDistance > 0 && !(onlyReadyCapstoneRemains && ONLY_REMAINING_CAPSTONE_PLACEMENT.spreadExceptionNote === false)) {
      preferredDistributionException = {
        code: "PREFERRED_DISTRIBUTION_EXCEPTION",
        allowedAnnualDistance,
        targetYearCounts: [...distribution.targetYearCounts],
        actualYearCounts,
        message: "This plan changes the usual yearly spread to keep at most two Economics courses per term."
      };
      annualDistributionException = {
        code: "ANNUAL_DISTRIBUTION_EXCEPTION",
        message: "This plan changes the usual yearly spread to keep at most two Economics courses per term."
      };
    }
  }
  selectedSearch.search.limit = searchLimit;

  const solutionTerms = selectedSearch.solution?.terms || slots.map(slot => ({
    slotId: slot.id,
    term: slot.label,
    displayTerm: slot.displayTerm || slot.termKey,
    academicYear: slot.academicYear || normalizedAcademicYear(normalizedSchedule?.academicYear),
    termKey: slot.termKey,
    scheduleTerm: slot.scheduleTerm,
    yearIndex: slot.yearIndex,
    absoluteStandingIndex: slot.absoluteStandingIndex,
    seniorStandingBasis: slot.seniorStandingBasis,
    isCurrentTerm: Boolean(slot.isCurrentTerm),
    inProgressPrerequisitesAvailable: slot.inProgressPrerequisitesAvailable,
    isSummer: slot.isSummer,
    courses: [...(slot.fixedCourses || [])]
  })).filter(term => !term.isSummer);
  const placedRequirementIds = new Set(solutionTerms.flatMap(term => term.courses.map(course => course.requirementId)));
  const unscheduled = selectedSearch.solution ? [] : unresolvedItems
    .filter(item => !placedRequirementIds.has(item.requirementId))
    .map(item => ({
      requirementId: item.requirementId,
      label: item.label,
      course: (item.options || []).join(" / ") || item.label,
      targetTerm: context?.expectedGraduationTerm || "your graduation target",
      reason: selectedSearch.failure === "SEARCH_INCOMPLETE"
        ? SEARCH_INCOMPLETE_MESSAGE
        : "The required courses do not fit in the terms in your plan.",
      individuallyBlocked: !selectedSearch.domains?.get(item.requirementId)?.length
    }));
  const actualYearCounts = distribution.targetYearCounts.map((targetCount, yearIndex) => ({
    yearIndex,
    targetCount,
    actualCount: solutionTerms.filter(term => term.yearIndex === yearIndex)
      .reduce((sum, term) => sum + term.courses.length, 0)
  }));
  const actualTermCounts = Object.fromEntries(Object.keys(distribution.targetTermCounts).map(slotId => [
    slotId,
    {
      targetCount: distribution.targetTermCounts[slotId],
      actualCount: solutionTerms.find(term => term.slotId === slotId)?.courses.length || 0
    }
  ]));
  const advisorChecks = solutionTerms.flatMap(term => term.courses.flatMap(course => (
    course.approvalRequired || []
  ).map(approval => ({ course: course.course, term: term.term, reason: approval.message }))));
  if (selectedSearch.failure === "SEARCH_INCOMPLETE") advisorChecks.push({
    course: "Plan search",
    term: null,
    reason: SEARCH_INCOMPLETE_MESSAGE
  });
  const summerFallbacks = solutionTerms.flatMap(term => term.courses
    .filter(course => course.source === "summer-last-resort")
    .map(course => ({
      course: course.course,
      term: term.term,
      reason: "Regular-term placement was not sufficient under the current prerequisites and schedule."
    })));
  const plan = {
    id: planVariant.id,
    label: planVariant.label,
    description: planningMode === "graduation_priority"
      ? "Graduation-priority pacing permits a heavier Economics load only when it is needed to reach the selected graduation term."
      : planVariant.description,
    academicYear: normalizedSchedule?.academicYear || null,
    isEarlyGraduation: Boolean(context?.earlyGraduation),
    isExtendedGraduation: Boolean(context?.extendedGraduation),
    planningMode,
    planningContext: context,
    distribution: { ...distribution, actualYearCounts, actualTermCounts },
    preferredDistributionException,
    terms: solutionTerms,
    unscheduled,
    advisorChecks,
    summerFallbacks,
    annualDistributionException,
    solverMetrics: selectedSearch.metrics,
    solverFailure: selectedSearch.failure,
    search: {
      ...selectedSearch.search,
      failure: selectedSearch.failure,
      solutionFound: Boolean(selectedSearch.solution)
    },
    rules: canonicalPlanningRuleSummaries()
  };
  finishGeneratedPlan(plan, {
    student, mapping, schedule: normalizedSchedule, prerequisites, context, policyBundle, advisorChecks,
    reachedSearchLimit: Boolean(selectedSearch.search.terminationReason === "NODE_LIMIT" && selectedSearch.solution),
    scheduleVerifiedOn: normalizedSchedule?.provider?.verifiedOn || null
  });

  let rawSolutions = selectedSearch.solutions?.length
    ? selectedSearch.solutions
    : selectedSearch.solution
      ? [{
          plan: selectedSearch.solution,
          metrics: selectedSearch.metrics || {},
          signature: planSignature(plan)
        }]
      : [];
  let materialized = rawSolutions.map(solution => materializeSolverCandidate(plan, solution, {
    student,
    mapping,
    schedule: normalizedSchedule,
    prerequisites,
    context,
    policyBundle
  }));
  if (rawSolutions.length > 0 && !materialized.some(candidate => candidate.validation.valid)) {
    const priorNodes = Number(selectedSearch.search?.nodesVisited || 0);
    const priorDurationMs = Number(selectedSearch.search?.durationMs || 0);
    const remainingNodeBudget = Math.max(0, searchLimit - priorNodes);
    const finalValidatorRescueLimit = Math.min(
      remainingNodeBudget,
      Math.max(1, Math.floor(searchLimit * FINAL_VALIDATOR_RESCUE_BUDGET_SHARE))
    );
    if (finalValidatorRescueLimit > 0) {
    const finalValidatorRescueRaw = runSearch("final-validator-rescue", {
      student,
      mapping,
      schedule: normalizedSchedule,
      prerequisites,
      courseCatalog,
      slots,
      context,
      distribution,
      planVariant,
      planningMode,
      allowConcurrentMath,
      policyBundle,
      requireAnnualCoverage: false,
      requireTargetDistribution: false,
      nodeLimit: finalValidatorRescueLimit,
      solutionBudget: solverSolutionBudget,
      excludedSolutionSignatures: rawSolutions.map(solution => solution.signature).filter(Boolean),
      searchStrategy: "rescue",
      ...(requirementPriority ? { requirementPriority, prioritizeEarlyRequirements: true } : {})
    });
    const finalValidatorRescue = offsetSolutionDiscovery(
      finalValidatorRescueRaw,
      priorNodes,
      priorDurationMs
    );
    selectedSearch.search = combineSearchDiagnostics(
      selectedSearch,
      finalValidatorRescue,
      priorNodes + finalValidatorRescueLimit,
      {},
      {
        innerSearchStage: "final-validator-rescue",
        annualCoverageRequired: false,
        preferredDistributionRequired: false,
        rescue: true,
        rescueReason: "NORMAL_SEARCH_FINAL_VALIDATOR_ZERO",
        searchStrategy: "rescue",
        softConstraintsRelaxed: ["PREFERRED_DISTRIBUTION", "ANNUAL_COVERAGE"]
      }
    );
    selectedSearch.search.rescueTriggered = true;
    selectedSearch.search.finalValidatorZeroRescue = true;
    const rescueSolutions = finalValidatorRescue.solutions || [];
    rawSolutions = [...rawSolutions, ...rescueSolutions];
    materialized = [
      ...materialized,
      ...rescueSolutions.map(solution => materializeSolverCandidate(plan, solution, {
        student,
        mapping,
        schedule: normalizedSchedule,
        prerequisites,
        context,
        policyBundle
      }))
    ];
    }
  }
  const finalExact = new Map();
  let finalExactDuplicatesRemoved = 0;
  for (const candidate of materialized) {
    if (!candidate.validation.valid) continue;
    const signature = planSignature(candidate);
    if (finalExact.has(signature)) {
      finalExactDuplicatesRemoved += 1;
      continue;
    }
    finalExact.set(signature, candidate);
  }
  const finalValid = [...finalExact.values()];
  const rejected = materialized.filter(candidate => !candidate.validation.valid);
  const strategyIneligibleReasons = {};
  const eligibleFinalValid = finalValid.filter(candidate => {
    const assessment = assessStrategyEligibility(candidate, planVariant, effectiveStrategyBaseline);
    candidate.strategyEligibility = assessment;
    if (!assessment.eligible) {
      strategyIneligibleReasons[assessment.reason] = Number(strategyIneligibleReasons[assessment.reason] || 0) + 1;
    }
    return assessment.eligible;
  });
  const semanticGroups = new Map();
  let semanticDuplicatesRemoved = 0;
  for (const candidate of eligibleFinalValid) {
    const signature = semanticPlanSignature(candidate);
    const existing = semanticGroups.get(signature);
    if (!existing) {
      semanticGroups.set(signature, candidate);
      continue;
    }
    semanticDuplicatesRemoved += 1;
    if (compareStrategyCandidates(candidate, existing, { planVariant, student, prerequisites }) < 0) {
      semanticGroups.set(signature, candidate);
    }
  }
  const rankedCandidates = [...semanticGroups.values()]
    .sort((left, right) => compareStrategyCandidates(left, right, { planVariant, student, prerequisites }))
    .slice(0, Math.max(1, Number(candidateLimit) || CANDIDATE_POOL_LIMIT));
  const candidatePool = candidatePoolSummary(
    selectedSearch.search,
    finalValid,
    eligibleFinalValid,
    rankedCandidates,
    rejected,
    finalExactDuplicatesRemoved,
    semanticDuplicatesRemoved,
    strategyIneligibleReasons
  );
  for (const [index, candidate] of rankedCandidates.entries()) {
    candidate.candidateRank = index + 1;
    candidate.strategyScore = strategyScore(candidate, { planVariant, student, prerequisites });
    candidate.safetyScore = planSafetyMetrics(candidate);
    candidate.candidatePool = candidatePool;
    candidate.search = {
      ...candidate.search,
      ...selectedSearch.search,
      firstFinalValidatorPlanNode: candidatePool.firstFinalValidatorPlanNode,
      incumbentPreservedAtLimit: candidatePool.incumbentPreservedAtLimit
    };
    Object.defineProperty(candidate.search, "timeToFirstFinalValidatorPlanMs", {
      value: candidatePool.timeToFirstFinalValidatorPlanMs,
      enumerable: false,
      configurable: true
    });
    if (candidate.feasibility) candidate.feasibility.search = candidate.search;
  }
  const selected = rankedCandidates[0] || plan;
  selected.strategyEligibility = rankedCandidates[0]?.strategyEligibility || {
    eligible: planVariant.strategy !== "explore-first",
    reason: Object.keys(strategyIneligibleReasons).sort()[0] || null,
    baselineFirstYearLoad: effectiveStrategyBaseline ? plannerTrackedYearLoad(effectiveStrategyBaseline, 0) : null,
    candidateFirstYearLoad: planVariant.strategy === "explore-first" ? plannerTrackedYearLoad(plan, 0) : null
  };
  selected.candidatePool = candidatePool;
  Object.defineProperty(selected, "_candidateReserve", {
    value: rankedCandidates,
    enumerable: false,
    configurable: true
  });
  return selected;
}


export function buildEconomicsTermPlans(args) {
  const policyBundle = args.policyBundle || runtimePolicyBundle();
  const metricsDiagnostics = args.collectDiagnostics ? {
    schemaVersion: 1,
    strategyAttempts: [],
    searchAttempts: []
  } : null;
  const baseContext = args.planningContext || resolvePlanningContext(args.student || {});
  const context = withCatalogApplicability(baseContext, args.student || {}, policyBundle, args.catalogApplicability);
  if ((context.isTransferStudent && !context.transferValidation.valid)
    || (context.customGraduationEnabled && !context.customGraduationValidation.valid)
    || !context.planningValidation?.valid) {
    return {
      context,
      plans: [],
      candidateOutcomes: [],
      convergences: [],
      planningGaps: [],
      ...(metricsDiagnostics ? {
        metricsDiagnostics: {
          ...metricsDiagnostics,
          invalidInput: {
            code: context.isTransferStudent && !context.transferValidation.valid
              ? "INVALID_TRANSFER_CONTEXT"
              : context.customGraduationEnabled && !context.customGraduationValidation.valid
                ? "INVALID_CUSTOM_GRADUATION_CONTEXT"
              : "INVALID_PLANNING_CONTEXT",
            errors: [
              ...(context.transferValidation?.errors || []),
              ...(context.customGraduationValidation?.errors || []),
              ...(context.planningValidation?.errors || [])
            ]
          }
        }
      } : {})
    };
  }
  const planningContext = args.student?.planCreationDate ? context : null;
  // When a rule already proves that no plan can exist (ECO 461 needs senior standing in a Winter
  // term, and every Winter term before the target blocks it), skip the full search. The search
  // could only confirm the same result, and for some targets it takes over a minute.
  const provenBeforeSearch = planningContext && args.mapping
    ? seniorStandingTimingBlockers(args.mapping, planningContext, policyBundle) : [];
  if (provenBeforeSearch.length) {
    return {
      context,
      plans: [],
      candidateOutcomes: [],
      convergences: [],
      planningGaps: [],
      ...(metricsDiagnostics ? {
        metricsDiagnostics: {
          ...metricsDiagnostics,
          provenBeforeSearch: provenBeforeSearch.map(item => item.code),
          strategyAttempts: []
        }
      } : {})
    };
  }
  const earlyContext = planningContext?.earlyComparisonRequested && !planningContext.isTransferStudent
    && isPlanningStrategyEligible(EARLY_GRADUATION_VARIANT.id, planningContext.effectiveStanding)
    ? withCatalogApplicability(buildEarlyGraduationContext(planningContext), args.student || {}, policyBundle, args.catalogApplicability)
    : null;
  const standing = planningContext?.effectiveStanding || String(args.student?.academicStanding || "freshman").toLowerCase();

  function buildCandidate(candidateContext, variant, graduationPriorityEligible, contextKind, strategyBaseline = null) {
    const attempts = [];
    function runCandidateAttempt(mode, allowConcurrentMath) {
      const startedAt = diagnosticsNow();
      const plan = buildEconomicsTermPlan({
        ...args,
        planningContext: candidateContext,
        planVariant: variant,
        planningMode: mode,
        allowConcurrentMath,
        policyBundle,
        metricsDiagnostics,
        diagnosticContext: { contextKind },
        strategyBaseline
      });
      if (metricsDiagnostics) {
        const pool = plan?.candidatePool || null;
        const search = plan?.search || {};
        metricsDiagnostics.strategyAttempts.push({
          contextKind,
          strategyId: variant.id,
          strategyLabel: variant.label,
          strategy: variant.strategy,
          planningMode: mode,
          allowConcurrentMath,
          approvalMode: allowConcurrentMath ? "DOCUMENTED_CONCURRENCY_ALLOWED" : "STRICT_PREREQUISITES",
          concurrencyMode: allowConcurrentMath ? "ALLOW_APPROVED_CONCURRENCY" : "NO_CONCURRENCY",
          attempted: true,
          durationMs: roundDiagnosticDuration(diagnosticsNow() - startedAt),
          complete: Boolean(search.complete),
          exhaustive: Boolean(search.complete),
          terminationReason: search.terminationReason || (search.complete ? "EXHAUSTED" : null),
          failure: plan?.solverFailure || search.failure || null,
          solutionFound: Boolean(search.solutionFound),
          validationValid: Boolean(plan?.validation?.valid),
          validationErrors: plan?.validation?.errors || [],
          nodesVisited: Number(search.nodesVisited || 0),
          nodeLimit: Number(search.limit || TERM_SOLVER_NODE_LIMIT),
          perInvocationSolutionLimit: Number(search.solutionLimit || TERM_SOLVER_SOLUTION_BUDGET),
          rawSolutionsByStage: (search.attempts?.length ? search.attempts : [search]).map(attempt => ({
            stage: attempt.innerSearchStage || attempt.searchStrategy || "preferred-distribution",
            solutionLimit: Number(attempt.solutionLimit || TERM_SOLVER_SOLUTION_BUDGET),
            rawSolutionsEncountered: Number(attempt.validSolutionCount || 0),
            terminationReason: attempt.terminationReason || (attempt.complete ? "EXHAUSTED" : null)
          })),
          totalRawSolutionsAcrossAttemptChain: Number(pool?.totalRawSolutionsAcrossAttemptChain || search.validSolutionCount || 0),
          completeSchedulesExamined: Number(pool?.completeSchedulesExamined || search.completeSchedulesExamined || 0),
          prerequisiteValidSchedules: Number(pool?.prerequisiteValidSchedules || search.prerequisiteValidSchedules || 0),
          finalValidSchedules: Number(pool?.finalValidSchedules || 0),
          eligibleFinalValidSchedules: Number(pool?.eligibleFinalValidSchedules || 0),
          validatorRejectedSchedules: Number(pool?.validatorRejectedSchedules || 0),
          validatorRejectionReasons: pool?.validatorRejectionReasons || {},
          exactDuplicatesRemoved: Number(pool?.exactDuplicatesRemoved || search.exactDuplicatesRemoved || 0),
          semanticDuplicatesRemoved: Number(pool?.semanticDuplicatesRemoved || 0),
          strategyIneligibleSchedules: Number(pool?.strategyIneligibleSchedules || 0),
          strategyIneligibleReasons: pool?.strategyIneligibleReasons || {},
          retainedDistinctSchedules: Number(pool?.retainedDistinctSchedules || 0),
          candidatePoolSize: Number(pool?.retainedDistinctSchedules || 0),
          firstSolutionNode: search.firstSolutionNode ?? null,
          firstFinalValidatorPlanNode: pool?.firstFinalValidatorPlanNode ?? null,
          timeToFirstFinalValidatorPlanMs: pool?.timeToFirstFinalValidatorPlanMs ?? null,
          finalValidCandidatesAfterFirst: Math.max(0, Number(pool?.finalValidSchedules || 0) - 1),
          firstIncumbentSignature: pool?.firstIncumbentSignature || null,
          incumbentPreservedAtLimit: Boolean(pool?.incumbentPreservedAtLimit),
          rescueTriggered: Boolean(search.rescueTriggered),
          finalValidatorZeroRescue: Boolean(search.finalValidatorZeroRescue),
          rescueAttempts: (search.attempts || []).filter(attempt => attempt.rescue).length,
          rescueSucceeded: Boolean(search.rescueTriggered && Number(pool?.finalValidSchedules || 0) > 0)
        });
      }
      return plan;
    }
    for (const mode of ["standard", ...(graduationPriorityEligible ? ["graduation_priority"] : [])]) {
      // policy/provenance/owner-approval-decisions-2026-11-24.md#Decision-3: try without approval pairings first.
      let plan = runCandidateAttempt(mode, false);
      attempts.push(plan);
      const strictReserve = plan?._candidateReserve || [];
      if (strictReserve.length) {
        return { variant, selected: strictReserve[0], reserve: strictReserve, attempts };
      }
      if (plan?.search?.complete === false) {
        return { variant, selected: plan || null, reserve: [], attempts };
      }
      if (!plan?.validation?.valid) {
        plan = runCandidateAttempt(mode, true);
        attempts.push(plan);
      }
      const approvalReserve = plan?._candidateReserve || [];
      if (approvalReserve.length) return { variant, selected: approvalReserve[0], reserve: approvalReserve, attempts };
      if (plan?.search?.complete === false) return { variant, selected: plan || null, reserve: [], attempts };
    }
    return { variant, selected: attempts.at(-1) || null, reserve: [], attempts };
  }

  function fallbackIsSafe(topCandidate, alternative) {
    if (!topCandidate || !alternative) return false;
    if (topCandidate.feasibilityStatus !== alternative.feasibilityStatus) return false;
    const top = planSafetyMetrics(topCandidate);
    const next = planSafetyMetrics(alternative);
    return capstoneYearIndex(alternative) <= capstoneYearIndex(topCandidate)
      && next.approvalWeight <= top.approvalWeight
      && next.conditionCount <= top.conditionCount
      && next.maxEco <= top.maxEco
      && next.loadSquares <= top.loadSquares;
  }

  function selectDistinctRepresentative(result, owners, convergences) {
    const selectableCandidates = result.reserve.length
      ? result.reserve
      : (result.selected?.validation?.valid ? [result.selected] : []);
    const top = selectableCandidates[0] || null;
    for (const candidate of selectableCandidates) {
      const signature = semanticPlanSignature(candidate);
      if (owners.has(signature)) continue;
      if (candidate !== top && !fallbackIsSafe(top, candidate)) continue;
      candidate.selectionReason = candidate === top ? "TOP_RANKED" : "NEXT_DISTINCT_RESERVE";
      owners.set(signature, candidate);
      return { ...result, selected: candidate };
    }

    if (top) {
      const samePlan = selectableCandidates.find(candidate => owners.has(semanticPlanSignature(candidate)));
      const kept = samePlan ? owners.get(semanticPlanSignature(samePlan)) : null;
      if (kept) {
        convergences.push({
          code: "PLANS_CONVERGED",
          keptPlanId: kept.id,
          keptLabel: kept.label,
          convergedPlanId: result.variant.id,
          convergedLabel: result.variant.label,
          message: `${kept.label} and ${result.variant.label} produce the same validated schedule because no meaningful distinct alternative remains.`
        });
      }
    }
    return { ...result, selected: null };
  }

  const graduationPriorityEligible = Boolean(
    planningContext && (planningContext.remainingYears <= 2 || standing === "senior")
  );
  const normalVariants = PLAN_VARIANTS.filter(variant => isPlanningStrategyEligible(variant.id, standing));
  const normalContextKind = planningContext?.extendedGraduation
    ? "extended-graduation-horizon"
    : planningContext?.customGraduationEnabled
      ? "custom-graduation-horizon"
    : planningContext?.isTransferStudent && planningContext?.earlyGraduation
      ? "compressed-transfer-horizon"
      : "standard-horizon";
  const balancedVariant = normalVariants.find(variant => variant.strategy === "balanced");
  const exploreVariant = normalVariants.find(variant => variant.strategy === "explore-first");
  const balancedCandidateResult = buildCandidate(
    planningContext,
    balancedVariant,
    graduationPriorityEligible,
    normalContextKind
  );
  const balancedBaseline = balancedCandidateResult.reserve[0]
    || (balancedCandidateResult.selected?.validation?.valid ? balancedCandidateResult.selected : null);
  let exploreCandidateResult = null;
  if (exploreVariant) {
    if (!balancedBaseline) {
      const balancedIncomplete = balancedCandidateResult.selected?.search?.complete === false;
      exploreCandidateResult = {
        variant: exploreVariant,
        selected: null,
        reserve: [],
        attempts: [],
        strategySuppression: balancedIncomplete
          ? {
              code: "SEARCH_INCOMPLETE",
              message: "The Balanced search stopped before a valid baseline was established, so Explore the Major could not be evaluated."
            }
          : {
              code: "EXPLORE_BASELINE_UNAVAILABLE",
              message: "Explore the Major requires a valid Balanced plan with the same fixed graduation term."
            }
      };
    } else if (plannerTrackedYearLoad(balancedBaseline, 0) === 0 || Number(planningContext?.remainingYears || 0) <= 1) {
      exploreCandidateResult = {
        variant: exploreVariant,
        selected: null,
        reserve: [],
        attempts: [],
        strategySuppression: {
          code: "EXPLORE_NO_LIGHTER_FIRST_YEAR",
          message: "The selected Balanced plan already has no planner-tracked work in the first planned year, so no lighter Explore the Major plan is possible."
        }
      };
    } else {
      exploreCandidateResult = buildCandidate(
        planningContext,
        exploreVariant,
        graduationPriorityEligible,
        normalContextKind,
        balancedBaseline
      );
    }
  }
  const normalCandidateResults = [balancedCandidateResult, ...(exploreCandidateResult ? [exploreCandidateResult] : [])];
  const earlyCandidateResult = earlyContext
    ? buildCandidate(earlyContext, EARLY_GRADUATION_VARIANT, true, "early-graduation-horizon")
    : null;
  const candidateResults = [
    ...normalCandidateResults,
    ...(earlyCandidateResult ? [earlyCandidateResult] : [])
  ];
  const semanticOwners = new Map();
  const convergences = [];
  const selectedResults = candidateResults.map(result => (
    result.reserve.length || result.selected?.validation?.valid
      ? selectDistinctRepresentative(result, semanticOwners, convergences)
      : result
  ));
  const normalSelectedCandidates = selectedResults
    .filter(result => result.variant.strategy !== "one-year-early")
    .map(result => result.selected)
    .filter(plan => plan?.validation?.valid);
  const earlySelectedCandidate = selectedResults
    .filter(result => result.variant.strategy === "one-year-early")
    .map(result => result.selected)
    .find(plan => plan?.validation?.valid) || null;
  const earliestNormalCapstoneYearIndex = normalSelectedCandidates.length
    ? Math.min(...normalSelectedCandidates.map(capstoneYearIndex))
    : Number.POSITIVE_INFINITY;
  const distinctCandidates = normalSelectedCandidates
    .filter(plan => capstoneYearIndex(plan) <= earliestNormalCapstoneYearIndex)
    .sort(compareEconomicsPlans);
  const normalDisplayLimit = ["freshman", "sophomore"].includes(standing) ? 2 : 1;
  const plans = [
    ...distinctCandidates.slice(0, normalDisplayLimit),
    ...(earlySelectedCandidate ? [earlySelectedCandidate] : [])
  ];

  const displayedIds = new Set(plans.map(plan => plan.id));
  const convergenceById = new Map(convergences.map(item => [item.convergedPlanId, item]));
  const candidateOutcomes = selectedResults.map(result => {
    const plan = result.selected || result.attempts.at(-1) || null;
    const displayed = Boolean(plan && displayedIds.has(plan.id));
    const substitute = result.selected?.selectionReason === "NEXT_DISTINCT_RESERVE";
    const pool = plan?.candidatePool || null;
    let suppressionReason = null;
    if (result.strategySuppression) suppressionReason = result.strategySuppression;
    else if (!result.reserve.length && plan?.search?.complete === false) suppressionReason = {
      code: "SEARCH_INCOMPLETE",
      message: plan?.strategyEligibility?.eligible === false
        ? "No qualifying Explore the Major incumbent was found before the deterministic search limit. This does not prove that no qualifying plan exists."
        : SEARCH_INCOMPLETE_MESSAGE
    };
    else if (!plan?.validation?.valid) suppressionReason = {
      code: plan?.feasibilityStatus === FEASIBILITY_STATUS.SEARCH_INCOMPLETE ? "SEARCH_INCOMPLETE" : "NOT_FEASIBLE",
      message: plan?.feasibilityStatus === FEASIBILITY_STATUS.SEARCH_INCOMPLETE
        ? SEARCH_INCOMPLETE_MESSAGE
        : plan?.unscheduled?.[0]?.reason || plan?.validation?.errors?.[0] || "The candidate does not satisfy the planning rules."
    };
    else if (!result.reserve.length && plan?.strategyEligibility?.eligible === false) suppressionReason = {
      code: plan.strategyEligibility.reason === "EXPLORE_NOT_LIGHTER_THAN_BALANCED"
        ? "EXPLORE_NO_LIGHTER_PLAN"
        : "EXPLORE_NO_VALID_DISTINCT_PLAN",
      message: plan.strategyEligibility.reason === "EXPLORE_NOT_LIGHTER_THAN_BALANCED"
        ? "The exhaustive bounded search found no final-valid plan with a lighter first planned year than Balanced."
        : "The exhaustive bounded search found no final-valid lighter plan that was materially distinct from Balanced."
    };
    else if (!result.selected && convergenceById.has(result.variant.id)) suppressionReason = {
      code: "SEMANTIC_CONVERGENCE",
      message: convergenceById.get(result.variant.id).message
    };
    else if (!displayed && result.variant.strategy !== "one-year-early" && plan?.validation?.valid && capstoneYearIndex(plan) > earliestNormalCapstoneYearIndex) suppressionReason = {
      code: "LATER_CAPSTONE_FALLBACK_NOT_NEEDED",
      message: "This alternative places ECO 461 in a later senior Winter even though an earlier eligible senior Winter is feasible."
    };
    else if (!displayed) suppressionReason = {
      code: standing === "senior" ? "LOWER_SENIOR_RANK" : "DISPLAY_LIMIT",
      message: standing === "senior"
        ? "A safer or more balanced completion schedule ranked higher."
        : "A higher-ranked distinct plan fills the standing-specific display limit."
    };
    return {
      id: result.variant.id,
      label: result.variant.label,
      status: plan?.feasibilityStatus || FEASIBILITY_STATUS.NOT_FEASIBLE,
      displayed,
      selectedCandidateRank: result.selected?.candidateRank || null,
      reserveCandidatesAvailable: result.selected?.candidateRank
        ? Math.max(0, result.reserve.length - result.selected.candidateRank)
        : result.reserve.length,
      candidatePool: pool,
      substitutionReason: substitute ? "NEXT_DISTINCT_RESERVE" : null,
      suppressionReason,
      reasons: displayed || plan?.validation?.valid
        ? (substitute
            ? [{ code: "NEXT_DISTINCT_RESERVE", message: `${result.variant.label} uses its next-best distinct validated schedule.` }]
            : (suppressionReason ? [suppressionReason] : []))
        : uniquePlanningGaps([
            ...(plan?.unscheduled || []),
            ...(plan?.feasibilityStatus === FEASIBILITY_STATUS.SEARCH_INCOMPLETE ? [] : (plan?.validation?.errors || []))
          ], args.mapping?.requirements || [])
    };
  });
  const expectedPlanCount = normalDisplayLimit + (earlyContext ? 1 : 0);
  const planSetValidation = validatePlanSet(plans);
  const allAttemptedPlans = selectedResults.map(result => result.selected || result.attempts.at(-1)).filter(Boolean);
  const hasIncompleteSearch = allAttemptedPlans.some(plan => plan.feasibilityStatus === FEASIBILITY_STATUS.SEARCH_INCOMPLETE);
  const planningGaps = uniquePlanningGaps([
    ...(plans.length ? [] : allAttemptedPlans.flatMap(plan => plan.unscheduled || [])),
    ...(plans.length ? [] : allAttemptedPlans.flatMap(plan => (
      plan.feasibilityStatus === FEASIBILITY_STATUS.SEARCH_INCOMPLETE ? [] : (plan.validation?.errors || [])
    ))),
    ...convergences,
    ...(plans.length < expectedPlanCount ? [{
      code: "FEWER_THAN_EXPECTED_VALID_PLANS",
      message: plans.length
        ? "Only one plan fits your situation."
        : hasIncompleteSearch
          ? SEARCH_INCOMPLETE_MESSAGE
          : displayMessage(policyBundle.messages, "noPlan.noneFits")
    }] : [])
  ], args.mapping?.requirements || []).filter(item => item.code !== "FEWER_THAN_EXPECTED_VALID_PLANS"
    || !candidateOutcomes.some(outcome => outcome.reasons?.some(reason => reason.code === "NO_COMPLETE_ASSIGNMENT")));
  const plansWithChoices = annotateEconomicsPlanChoices({
    plans,
    student: args.student || {},
    mapping: args.mapping,
    schedule: args.schedule,
    prerequisites: args.prerequisites || {},
    courseCatalog: args.courseCatalog || [],
    context: planningContext,
    policyBundle
  });
  if (!plansWithChoices.length && metricsDiagnostics && !args._approvedOverloadDiagnostic) {
    const diagnosticStudent = { ...(args.student || {}), termLoadOverrides: { ...(args.student?.termLoadOverrides || {}) } };
    for (const slot of buildPlanningSlots(planningContext).filter(item => !item.isSummer && item.newCoursesAllowed !== false)) {
      const existing = diagnosticStudent.termLoadOverrides[slot.id] || {};
      if (existing.advisorApproval === "NOT_APPROVED" || existing.academicProbationStatus === "ON_ACADEMIC_PROBATION") continue;
      diagnosticStudent.termLoadOverrides[slot.id] = {
        ...existing,
        advisorApproval: "APPROVED",
        academicProbationStatus: "NOT_ON_ACADEMIC_PROBATION"
      };
    }
    const approvedCeilingSearch = buildEconomicsTermPlans({ ...args, student: diagnosticStudent, _approvedOverloadDiagnostic: true, _markedPrerequisiteDiagnostic: true });
    metricsDiagnostics.approvedOverloadSearchFoundPlan = approvedCeilingSearch.plans.length > 0;
  }
  if (!plansWithChoices.length && metricsDiagnostics && !args._withoutReservationDiagnostic
    && Object.values(args.student?.reservedCourseUnits || {}).some(value => Number(value) > 0)) {
    const reservationFreeStudent = { ...(args.student || {}), reservedCourseUnits: {} };
    const reservationFreeSearch = buildEconomicsTermPlans({ ...args, student: reservationFreeStudent, _withoutReservationDiagnostic: true, _markedPrerequisiteDiagnostic: true });
    metricsDiagnostics.reservedRoomSearchFoundPlan = reservationFreeSearch.plans.length > 0;
  }
  // owner-unmarked-prerequisite-2026-11-26: when no plan fits and a marked course has an unmarked
  // prerequisite, plan again with that prerequisite counted as done. The no-plan message asks the student
  // to mark it only when this second search finds a plan.
  if (!plansWithChoices.length && metricsDiagnostics && !args._markedPrerequisiteDiagnostic && typeof args.remapStudent === "function") {
    const unmarked = unmarkedPrerequisites(args.student?.courses || [], policyBundle?.rules || []);
    if (unmarked.length) {
      const added = [...new Set(unmarked.map(item => item.gap.options[0]))];
      const markedStudent = { ...(args.student || {}), courses: [...(args.student?.courses || []), ...added.map(code => ({ code, status: "completed" }))] };
      const markedSearch = buildEconomicsTermPlans({ ...args, student: markedStudent, mapping: args.remapStudent(markedStudent),
        _markedPrerequisiteDiagnostic: true, _approvedOverloadDiagnostic: true, _withoutReservationDiagnostic: true });
      metricsDiagnostics.markedPrerequisiteSearchFoundPlan = markedSearch.plans.length > 0;
    }
  }
  return {
    context: planningContext,
    earlyGraduationContext: earlyContext,
    plans: plansWithChoices,
    candidateOutcomes,
    convergences,
    planningGaps,
    planSetValidation: { ...planSetValidation, displayedPlanCount: plans.length },
    ...(metricsDiagnostics ? { metricsDiagnostics } : {})
  };
}

export {
  EARLY_GRADUATION_VARIANT,
  PLAN_VARIANTS,
  compareStrategyCandidates as compareCp5ReferenceCandidates,
  materializeSolverCandidate as materializeCp5ReferenceCandidate,
  planSignature as exactPlanSignature
};
