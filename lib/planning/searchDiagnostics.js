// Explains how a plan search ended: feasibility status, solver counters and candidate-pool summaries.
// Moved out of lib/planning/economics.js (split, 2026-12-04).
import { availabilityIsStale } from "./scheduleProvider.js";
import { TERM_SOLVER_NODE_LIMIT, TERM_SOLVER_SOLUTION_BUDGET } from "./termSolver.js";
import { SCHEDULE_PROVENANCE, courseScheduleProvenance, planPublicationStatus } from "./notices.js";
import { semanticPlanSignature } from "./planComparison.js";

export const FEASIBILITY_STATUS = Object.freeze({
  VERIFIED: "VERIFIED_FEASIBLE",
  CONDITIONAL: "CONDITIONALLY_FEASIBLE",
  PRELIMINARY: "PRELIMINARY_ONLY",
  SEARCH_INCOMPLETE: "SEARCH_INCOMPLETE",
  NOT_FEASIBLE: "NOT_FEASIBLE"
});

export const SEARCH_INCOMPLETE_MESSAGE = "The planner could not finish checking all possible course arrangements. This does not mean that completion is impossible. The schedule requires another planning attempt or advisor review.";

function searchEndedWithoutSolution(plan = {}) {
  const search = plan.search || plan.feasibility?.search;
  return plan?.solverFailure === "SEARCH_INCOMPLETE"
    || search?.failure === "SEARCH_INCOMPLETE"
    || (search?.complete === false
      && search?.solutionFound === false
      && ["NODE_LIMIT", "TIMEOUT"].includes(search?.terminationReason));
}

export function classifyFeasibility(plan, student = {}) {
  if (searchEndedWithoutSolution(plan)) return FEASIBILITY_STATUS.SEARCH_INCOMPLETE;
  if (!plan?.validation?.valid) return FEASIBILITY_STATUS.NOT_FEASIBLE;
  const courses = (plan.terms || []).flatMap(term => term.courses || []);
  if (courses.some(course => course.source === "summer-last-resort")) return FEASIBILITY_STATUS.CONDITIONAL;
  const preliminary = courses.some(course => ["requirement-placeholder", "catalog-statement", "historical-pattern"].includes(course.source));
  if (preliminary) return FEASIBILITY_STATUS.PRELIMINARY;
  const conditional = (plan.validation.conditions || []).some(condition => condition.reasonCode === "TERM_OVERLOAD_APPROVED") || courses.some(course => (
    (Array.isArray(course.approvalRequired) && course.approvalRequired.length > 0)
    || (courseScheduleProvenance(course) === SCHEDULE_PROVENANCE.PUBLISHED_SCHEDULE && (
      ["waitlisted", "unknown"].includes(course.availability?.status)
      || !course.meeting?.days?.length
      || !Number.isFinite(course.meeting?.startMinutes)
      || !Number.isFinite(course.meeting?.endMinutes)
      || availabilityIsStale(course.availability, student.planCreationDate)
    ))
  ));
  return conditional ? FEASIBILITY_STATUS.CONDITIONAL : FEASIBILITY_STATUS.VERIFIED;
}

export function buildFeasibilityDetails(plan, student = {}, search = null) {
  const courses = (plan?.terms || []).flatMap(term => (term.courses || []).map(course => ({ ...course, term: term.term })));
  const requiredApprovals = [...new Map(courses.flatMap(course => (
    Array.isArray(course.approvalRequired) ? course.approvalRequired : []
  )).map(item => [`${item.course}:${item.prerequisite}:${item.term}:${item.type}`, item])).values()];
  const enrollmentConditions = [];
  for (const course of courses) {
    const published = courseScheduleProvenance(course) === SCHEDULE_PROVENANCE.PUBLISHED_SCHEDULE;
    const status = course.availability?.status;
    if (published && ["waitlisted", "unknown"].includes(status)) {
      enrollmentConditions.push({
        type: status === "waitlisted" ? "waitlist" : "availability_unknown",
        course: course.course,
        section: course.section || null,
        term: course.term
      });
    }
    if (["verified-offering", "summer-last-resort"].includes(course.source)
      && availabilityIsStale(course.availability, student.planCreationDate)) {
      enrollmentConditions.push({
        type: "stale_availability",
        course: course.course,
        section: course.section || null,
        term: course.term,
        asOf: course.availability?.asOf || null
      });
    }
  }
  const preliminarySources = new Set(["requirement-placeholder"]);
  const verifiedCount = courses.filter(course => ["verified-offering", "summer-last-resort"].includes(course.source)).length;
  const preliminaryCount = courses.filter(course => preliminarySources.has(course.source)).length;
  const meetingComplete = courses.filter(course => (
    course.meeting?.days?.length
    && Number.isFinite(course.meeting?.startMinutes)
    && Number.isFinite(course.meeting?.endMinutes)
  )).length;
  const availabilityStates = new Set(courses.map(course => {
    if (!["verified-offering", "summer-last-resort"].includes(course.source)) return "unknown";
    if (!course.availability?.status) return "unknown";
    if (availabilityIsStale(course.availability, student.planCreationDate)) return "stale";
    return course.availability.status;
  }));
  const lastVerifiedAt = courses.map(course => course.availability?.asOf).filter(Boolean).sort().at(-1)
    || plan?.verification?.scheduleVerifiedOn
    || null;
  const overallStatus = classifyFeasibility(plan, student);
  const searchIncomplete = overallStatus === FEASIBILITY_STATUS.SEARCH_INCOMPLETE;
  return {
    overallStatus,
    verification: {
      offerings: planPublicationStatus(plan) === SCHEDULE_PROVENANCE.PLANNING_PROJECTION
        ? "planning_projection"
        : preliminaryCount === 0 ? "published" : verifiedCount === 0 ? "unpublished" : "mixed",
      meetings: courses.length === 0 ? "unknown" : meetingComplete === courses.length ? "verified" : meetingComplete ? "incomplete" : "unknown",
      availability: availabilityStates.size > 1 ? "mixed" : availabilityStates.has("stale") ? "stale" : availabilityStates.values().next().value || "unknown",
      lastVerifiedAt
    },
    requiredApprovals,
    enrollmentConditions: [...new Map(enrollmentConditions.map(item => [
      `${item.type}:${item.course}:${item.section}:${item.term}`,
      item
    ])).values()],
    warnings: [...new Set([
      ...(plan?.validation?.warnings || []),
      ...(plan?.warnings || []),
      ...(searchIncomplete ? [SEARCH_INCOMPLETE_MESSAGE] : [])
    ])],
    blockingReasons: searchIncomplete ? [] : [...new Set(plan?.validation?.errors || [])],
    search: search || plan?.feasibility?.search || {
      complete: true,
      nodesVisited: 0,
      limit: TERM_SOLVER_NODE_LIMIT
    }
  };
}

function mergeSearchCounters(left = {}, right = {}) {
  const keys = new Set([...Object.keys(left || {}), ...Object.keys(right || {})]);
  return Object.fromEntries([...keys].map(key => [key, Number(left[key] || 0) + Number(right[key] || 0)]));
}

export function combineSearchDiagnostics(first, second, limit, firstAttempt = {}, secondAttempt = {}) {
  const firstSearch = first.search || {};
  const secondSearch = second.search || {};
  const combined = {
    ...secondSearch,
    complete: Boolean(firstSearch.complete && secondSearch.complete),
    nodesVisited: Number(firstSearch.nodesVisited || 0) + Number(secondSearch.nodesVisited || 0),
    limit,
    completionAttempts: Number(firstSearch.completionAttempts || 0) + Number(secondSearch.completionAttempts || 0),
    prerequisiteFailures: Number(firstSearch.prerequisiteFailures || 0) + Number(secondSearch.prerequisiteFailures || 0),
    deadEnds: Number(firstSearch.deadEnds || 0) + Number(secondSearch.deadEnds || 0),
    deadEndsByRequirement: mergeSearchCounters(firstSearch.deadEndsByRequirement, secondSearch.deadEndsByRequirement),
    prerequisiteFailureReasons: mergeSearchCounters(firstSearch.prerequisiteFailureReasons, secondSearch.prerequisiteFailureReasons),
    firstSolutionNode: firstSearch.firstSolutionNode ?? (
      secondSearch.firstSolutionNode === null || secondSearch.firstSolutionNode === undefined
        ? null
        : Number(firstSearch.nodesVisited || 0) + secondSearch.firstSolutionNode
    ),
    validSolutionCount: Number(firstSearch.validSolutionCount || 0) + Number(secondSearch.validSolutionCount || 0),
    completeSchedulesExamined: Number(firstSearch.completeSchedulesExamined || firstSearch.completionAttempts || 0)
      + Number(secondSearch.completeSchedulesExamined || secondSearch.completionAttempts || 0),
    prerequisiteValidSchedules: Number(firstSearch.prerequisiteValidSchedules || firstSearch.validSolutionCount || 0)
      + Number(secondSearch.prerequisiteValidSchedules || secondSearch.validSolutionCount || 0),
    exactDuplicatesRemoved: Number(firstSearch.exactDuplicatesRemoved || 0)
      + Number(secondSearch.exactDuplicatesRemoved || 0),
    retainedSchedules: Number(secondSearch.retainedSchedules || 0),
    solutionLimit: Number(secondSearch.solutionLimit || firstSearch.solutionLimit || TERM_SOLVER_SOLUTION_BUDGET),
    totalRawSolutionsAcrossAttemptChain: Number(firstSearch.validSolutionCount || 0) + Number(secondSearch.validSolutionCount || 0),
    terminationReason: secondSearch.terminationReason || firstSearch.terminationReason || null,
    attempts: [
      ...(Array.isArray(firstSearch.attempts)
        ? firstSearch.attempts
        : [{ ...firstAttempt, ...firstSearch }]),
      { ...secondAttempt, ...secondSearch }
    ]
  };
  Object.defineProperty(combined, "durationMs", {
    value: Number(firstSearch.durationMs || 0) + Number(secondSearch.durationMs || 0),
    enumerable: false,
    configurable: true
  });
  return combined;
}

export function roundDiagnosticDuration(value) {
  return Math.round(Number(value || 0) * 100) / 100;
}

export function solverDiagnostic(result, context = {}, durationMs = 0) {
  const domains = result?.domains instanceof Map ? result.domains : new Map();
  const domainSizes = Object.fromEntries([...domains.entries()].map(([requirementId, choices]) => [
    requirementId,
    Array.isArray(choices) ? choices.length : 0
  ]));
  const search = result?.search || {};
  return {
    ...context,
    attempted: true,
    durationMs: roundDiagnosticDuration(durationMs),
    complete: Boolean(search.complete),
    exhaustive: Boolean(search.complete),
    terminationReason: search.terminationReason || (search.complete ? "EXHAUSTED" : null),
    failure: result?.failure || null,
    solutionFound: Boolean(result?.solution),
    nodesVisited: Number(search.nodesVisited || 0),
    nodeLimit: Number(search.limit || 0),
    solutionLimit: Number(search.solutionLimit || TERM_SOLVER_SOLUTION_BUDGET),
    rawSolutionsEncountered: Number(search.validSolutionCount || result?.solutions?.length || 0),
    solutionBudgetHit: search.terminationReason === "SOLUTION_BUDGET",
    domainSizes,
    emptyDomains: Object.entries(domainSizes).filter(([, size]) => size === 0).map(([requirementId]) => requirementId),
    completionAttempts: Number(search.completionAttempts || 0),
    completeSchedulesExamined: Number(search.completeSchedulesExamined || search.completionAttempts || 0),
    prerequisiteFailures: Number(search.prerequisiteFailures || 0),
    prerequisiteFailureReasons: search.prerequisiteFailureReasons || {},
    deadEnds: Number(search.deadEnds || 0),
    deadEndsByRequirement: search.deadEndsByRequirement || {},
    prerequisiteValidSchedules: Number(search.prerequisiteValidSchedules || search.validSolutionCount || 0),
    retainedSchedules: Number(search.retainedSchedules || result?.solutions?.length || 0),
    exactDuplicatesRemoved: Number(search.exactDuplicatesRemoved || 0),
    firstSolutionNode: search.firstSolutionNode ?? null,
    orderingTrace: Array.isArray(search.orderingTrace) ? search.orderingTrace : [],
    searchStrategy: search.searchStrategy || "normal",
    rescue: search.searchStrategy === "rescue" || context.innerSearchStage?.includes("rescue") || false,
    incumbentPreserved: Boolean(search.incumbentPreserved)
  };
}

export function candidatePoolSummary(search, finalValidPlans, eligibleFinalValidPlans, retainedPlans, rejectedPlans, exactDuplicatesRemoved, semanticDuplicatesRemoved, strategyIneligibleReasons = {}) {
  const firstFinalValid = [...eligibleFinalValidPlans]
    .filter(plan => Number.isFinite(Number(plan.searchDiscovery?.foundAtNode)))
    .sort((left, right) => left.searchDiscovery.foundAtNode - right.searchDiscovery.foundAtNode)[0] || null;
  const summary = {
    completeSchedulesExamined: Number(search?.completeSchedulesExamined || search?.completionAttempts || 0),
    prerequisiteValidSchedules: Number(search?.prerequisiteValidSchedules || search?.validSolutionCount || 0),
    finalValidSchedules: finalValidPlans.length,
    eligibleFinalValidSchedules: eligibleFinalValidPlans.length,
    strategyIneligibleSchedules: Math.max(0, finalValidPlans.length - eligibleFinalValidPlans.length),
    strategyIneligibleReasons,
    validatorRejectedSchedules: rejectedPlans.length,
    validatorRejectionReasons: Object.fromEntries(rejectedPlans.reduce((reasons, plan) => {
      const reason = plan.validation?.errors?.[0] || "The complete plan validator rejected this schedule.";
      reasons.set(reason, (reasons.get(reason) || 0) + 1);
      return reasons;
    }, new Map())),
    exactDuplicatesRemoved: Number(search?.exactDuplicatesRemoved || 0) + exactDuplicatesRemoved,
    semanticDuplicatesRemoved,
    retainedDistinctSchedules: retainedPlans.length,
    retainedReserveCount: retainedPlans.length,
    perInvocationSolutionLimit: Number(search?.solutionLimit || TERM_SOLVER_SOLUTION_BUDGET),
    rawSolutionsEncountered: Number(search?.validSolutionCount || 0),
    totalRawSolutionsAcrossAttemptChain: Number(search?.totalRawSolutionsAcrossAttemptChain || search?.validSolutionCount || 0),
    firstFinalValidatorPlanNode: firstFinalValid?.searchDiscovery?.foundAtNode ?? null,
    firstIncumbentSignature: firstFinalValid ? semanticPlanSignature(firstFinalValid) : null,
    incumbentPreservedAtLimit: Boolean(firstFinalValid && search?.complete === false),
    nodesVisited: Number(search?.nodesVisited || 0),
    limit: Number(search?.limit || TERM_SOLVER_NODE_LIMIT),
    complete: Boolean(search?.complete),
    terminationReason: search?.terminationReason || (search?.complete ? "EXHAUSTED" : null)
  };
  Object.defineProperty(summary, "timeToFirstFinalValidatorPlanMs", {
    value: firstFinalValid?.searchDiscovery?.foundAtMs ?? null,
    enumerable: false,
    configurable: true
  });
  return summary;
}
